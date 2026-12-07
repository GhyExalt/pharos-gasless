// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Call, PaymentContext, IERC165, ISponsor, ISponsorRegistry} from "./ISponsor.sol";

/// @title QuotaPolicySponsor
/// @notice Reusable Pharos type-0x53 contract payer with on-chain quota protection.
/// @dev The node calls willPay with msg.sender == ctx.sender. Acceptance reserves
///      gasLimit * maxFeePerGas because gasUsed is not known during authorization.
///      The SponsorRegistry later settles only gasUsed * effectiveGasPrice.
///      A body revert therefore still consumes this policy reservation.
contract QuotaPolicySponsor is ISponsor, IERC165 {
    uint256 public immutable chainId;
    ISponsorRegistry public immutable registry;

    address public owner;
    bool public enabled;
    bool public senderAllowlistEnabled;
    bool public targetAllowlistEnabled;

    uint32 public periodSeconds;
    uint256 public maxGasPrice;
    uint256 public maxReservationPerTx;
    uint256 public senderQuotaPerPeriod;
    uint256 public globalQuotaPerPeriod;

    mapping(address => bool) public allowedSender;
    mapping(address => bool) public allowedTarget;
    mapping(address => uint256) public senderSpentInPeriod;
    mapping(address => uint256) public senderPeriodOf;

    uint256 public globalSpentInPeriod;
    uint256 public globalPeriod;

    event Sponsored(
        address indexed sender,
        address indexed target,
        uint256 indexed period,
        uint256 reserved,
        uint256 senderRemaining,
        uint256 globalRemaining
    );
    event Rejected(address indexed sender, address indexed target, bytes32 reason, uint256 reserved);
    event ConfigUpdated();
    event SenderAllowed(address indexed sender, bool allowed);
    event TargetAllowed(address indexed target, bool allowed);
    event Funded(address indexed from, uint256 amount);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error NotOwner();
    error ZeroAddress();
    error InvalidPeriod();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        address registry_,
        uint256 chainId_,
        uint32 periodSeconds_,
        uint256 maxGasPrice_,
        uint256 maxReservationPerTx_,
        uint256 senderQuotaPerPeriod_,
        uint256 globalQuotaPerPeriod_
    ) {
        if (registry_ == address(0)) revert ZeroAddress();
        if (periodSeconds_ == 0) revert InvalidPeriod();
        registry = ISponsorRegistry(registry_);
        chainId = chainId_;
        owner = msg.sender;
        enabled = true;
        periodSeconds = periodSeconds_;
        maxGasPrice = maxGasPrice_;
        maxReservationPerTx = maxReservationPerTx_;
        senderQuotaPerPeriod = senderQuotaPerPeriod_;
        globalQuotaPerPeriod = globalQuotaPerPeriod_;
        globalPeriod = currentPeriod();
    }

    function currentPeriod() public view returns (uint256) {
        return block.timestamp / periodSeconds;
    }

    function senderRemaining(address sender) public view returns (uint256) {
        if (senderPeriodOf[sender] != currentPeriod()) return senderQuotaPerPeriod;
        uint256 spent = senderSpentInPeriod[sender];
        return spent >= senderQuotaPerPeriod ? 0 : senderQuotaPerPeriod - spent;
    }

    function globalRemaining() public view returns (uint256) {
        if (globalPeriod != currentPeriod()) return globalQuotaPerPeriod;
        return globalSpentInPeriod >= globalQuotaPerPeriod
            ? 0
            : globalQuotaPerPeriod - globalSpentInPeriod;
    }

    /// @notice Authorize one sponsored transaction and reserve its maximum fee.
    /// @dev Returns false instead of reverting for ordinary policy denials. The
    ///      protocol discards authorization-frame effects when this returns false.
    function willPay(PaymentContext calldata ctx) external returns (bool willing) {
        address target = ctx.calls.length == 1 ? ctx.calls[0].to : address(0);

        // Field-semantics guard: the official proposal layout is
        // (gasLimit, maxFeePerGas, maxPriorityFeePerGas) with priority <= maxFee.
        // A later non-official starter kit claims (contextFlags, gasLimit,
        // maxFeePerGas) in the same three slots (identical ABI types/selector).
        // If slot6 > slot5 the context cannot be a valid proposal-layout
        // context, so reinterpret it under the starter layout. This keeps the
        // quota correct under either node semantics.
        uint256 effectiveGasLimit = ctx.gasLimit;
        uint256 effectiveMaxFee = ctx.maxFeePerGas;
        if (ctx.maxPriorityFeePerGas > ctx.maxFeePerGas) {
            effectiveGasLimit = ctx.maxFeePerGas;
            effectiveMaxFee = ctx.maxPriorityFeePerGas;
        }
        uint256 reserved = effectiveGasLimit * effectiveMaxFee;

        if (!enabled) return _reject(ctx.sender, target, "DISABLED", reserved);
        if (ctx.chainId != chainId) return _reject(ctx.sender, target, "CHAIN", reserved);
        if (msg.sender != ctx.sender) return _reject(ctx.sender, target, "CALLER", reserved);
        if (ctx.calls.length != 1) return _reject(ctx.sender, target, "CALLS", reserved);
        if (effectiveMaxFee > maxGasPrice) return _reject(ctx.sender, target, "GAS_PRICE", reserved);
        if (reserved == 0 || reserved > maxReservationPerTx) {
            return _reject(ctx.sender, target, "TX_CAP", reserved);
        }
        if (senderAllowlistEnabled && !allowedSender[ctx.sender]) {
            return _reject(ctx.sender, target, "SENDER", reserved);
        }
        if (targetAllowlistEnabled && !allowedTarget[target]) {
            return _reject(ctx.sender, target, "TARGET", reserved);
        }

        uint256 period = currentPeriod();
        if (senderPeriodOf[ctx.sender] != period) {
            senderPeriodOf[ctx.sender] = period;
            senderSpentInPeriod[ctx.sender] = 0;
        }
        if (globalPeriod != period) {
            globalPeriod = period;
            globalSpentInPeriod = 0;
        }

        if (
            reserved > senderQuotaPerPeriod
                || senderSpentInPeriod[ctx.sender] > senderQuotaPerPeriod - reserved
        ) {
            return _reject(ctx.sender, target, "SENDER_QUOTA", reserved);
        }
        if (
            reserved > globalQuotaPerPeriod
                || globalSpentInPeriod > globalQuotaPerPeriod - reserved
        ) {
            return _reject(ctx.sender, target, "GLOBAL_QUOTA", reserved);
        }

        senderSpentInPeriod[ctx.sender] += reserved;
        globalSpentInPeriod += reserved;

        emit Sponsored(
            ctx.sender,
            target,
            period,
            reserved,
            senderQuotaPerPeriod - senderSpentInPeriod[ctx.sender],
            globalQuotaPerPeriod - globalSpentInPeriod
        );
        return true;
    }

    function _reject(address sender, address target, bytes32 reason, uint256 reserved)
        internal
        returns (bool)
    {
        emit Rejected(sender, target, reason, reserved);
        return false;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == type(IERC165).interfaceId || interfaceId == type(ISponsor).interfaceId;
    }

    /// @notice Lock PHRS in SponsorRegistry for this contract payer.
    /// @dev Registry probes ERC-165 before accepting a contract-payer deposit.
    function fund() external payable {
        registry.lockFor{value: msg.value}(address(this));
        emit Funded(msg.sender, msg.value);
    }

    function setRegistryMaxGasPrice(uint256 value) external onlyOwner {
        registry.setMaxGasPrice(value);
    }

    function requestRegistryWithdraw(uint256 amount) external onlyOwner {
        registry.withdraw(amount);
    }

    function claimRegistryWithdraw() external onlyOwner {
        registry.claim();
    }

    function sweep(address payable to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        (bool ok,) = to.call{value: address(this).balance}("");
        if (!ok) revert TransferFailed();
    }

    function setEnabled(bool value) external onlyOwner {
        enabled = value;
        emit ConfigUpdated();
    }

    function setAllowlistsEnabled(bool senderEnabled, bool targetEnabled) external onlyOwner {
        senderAllowlistEnabled = senderEnabled;
        targetAllowlistEnabled = targetEnabled;
        emit ConfigUpdated();
    }

    function setSenderAllowed(address sender, bool allowed) external onlyOwner {
        allowedSender[sender] = allowed;
        emit SenderAllowed(sender, allowed);
    }

    function setTargetAllowed(address target, bool allowed) external onlyOwner {
        allowedTarget[target] = allowed;
        emit TargetAllowed(target, allowed);
    }

    function setPolicy(
        uint32 periodSeconds_,
        uint256 maxGasPrice_,
        uint256 maxReservationPerTx_,
        uint256 senderQuotaPerPeriod_,
        uint256 globalQuotaPerPeriod_
    ) external onlyOwner {
        if (periodSeconds_ == 0) revert InvalidPeriod();
        periodSeconds = periodSeconds_;
        maxGasPrice = maxGasPrice_;
        maxReservationPerTx = maxReservationPerTx_;
        senderQuotaPerPeriod = senderQuotaPerPeriod_;
        globalQuotaPerPeriod = globalQuotaPerPeriod_;
        emit ConfigUpdated();
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    receive() external payable {}
}
