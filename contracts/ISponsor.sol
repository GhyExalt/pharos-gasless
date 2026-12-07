// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

struct Call {
    address to;
    uint256 value;
    bytes data;
}

struct PaymentContext {
    uint256 chainId;
    address sender;
    uint64 nonce;
    uint64 gasLimit;
    uint256 maxFeePerGas;
    uint256 maxPriorityFeePerGas;
    Call[] calls;
    bytes payerData;
}

interface IERC165 {
    function supportsInterface(bytes4 interfaceId) external view returns (bool);
}

/// @notice Pharos native sponsored-transaction payer interface.
/// @dev Interface ID / willPay selector: 0x1e0cf379.
interface ISponsor {
    function willPay(PaymentContext calldata ctx) external returns (bool willing);
}

/// @notice Subset of the Atlantic SponsorRegistry used by this project.
/// Registry: 0x6971878d08a820dcd2ac83a879752788ade4f6c5
interface ISponsorRegistry {
    function lock() external payable;
    function lockFor(address payer) external payable;
    function lockedBalanceOf(address payer) external view returns (uint256);
    function maxGasPriceOf(address payer) external view returns (uint256);
    function setMaxGasPrice(uint256 maxGasPrice) external;
    function withdrawalOf(address payer) external view returns (uint256 amount, uint256 unlockTime);
    function withdraw(uint256 amount) external;
    function claim() external;
}
