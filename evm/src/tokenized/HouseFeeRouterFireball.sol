// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IWrappedEther} from "./HouseFeeRouter.sol";

interface IFireballProtocolFanout {
    function fireball() external view returns (address);
    function weth() external view returns (address);
    function registeredCount() external view returns (uint64);
    function isAssetActive(address token) external view returns (bool);
    function depositToken(address token, uint256 amount) external returns (uint256 received);
    function depositETH() external payable;
    function harvest(address token) external;
}

interface IFireballCore {
    function fanout() external view returns (address);
}

/// Fresh 100% house-fee route for new NFT editions. Historical editions keep
/// their old immutable router and 8010-share claim ledger.
contract HouseFeeRouterFireball is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant EXPECTED_FANOUT = 0x0a87Da84277232720e0908CC7470e3A7f925748f;
    address public constant EXPECTED_FIREBALL = 0xF0545dA454A0b0A18D956d0d8Bd356CC100ef0B9;
    address public constant EXPECTED_USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    IWrappedEther public constant WETH = IWrappedEther(0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73);
    IFireballProtocolFanout public immutable FANOUT;

    event HouseFeePaid(address indexed source, address indexed token, uint256 amount);

    constructor(IFireballProtocolFanout recipient) {
        require(block.chainid == 4663 && address(recipient) == EXPECTED_FANOUT, "Wrong chain or fanout");
        require(address(recipient).code.length != 0 && address(WETH).code.length != 0, "Missing dependency");
        require(
            recipient.fireball() == EXPECTED_FIREBALL && recipient.weth() == address(WETH)
                && recipient.registeredCount() != 0 && recipient.isAssetActive(address(WETH))
                && recipient.isAssetActive(EXPECTED_USDG)
                && IFireballCore(EXPECTED_FIREBALL).fanout() == address(recipient),
            "Fireball identity mismatch"
        );
        FANOUT = recipient;
    }

    function pay(IERC20 token, uint256 amount) external nonReentrant {
        require(address(token).code.length != 0 && amount != 0, "Invalid fee");
        uint256 beforeBalance = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        require(token.balanceOf(address(this)) - beforeBalance == amount, "Unsupported transfer tax");
        _deposit(token, amount);
        emit HouseFeePaid(msg.sender, address(token), amount);
    }

    function payNative() external payable nonReentrant { _payNative(msg.sender, msg.value); }
    receive() external payable nonReentrant { _payNative(msg.sender, msg.value); }

    function _payNative(address source, uint256 amount) private {
        require(amount != 0, "Zero fee");
        FANOUT.depositETH{value: amount}();
        emit HouseFeePaid(source, address(WETH), amount);
    }

    /// Only deposits funds sent directly to this router. Anyone may trigger it;
    /// there is no arbitrary recipient or withdrawal authority.
    function flush(IERC20 token) external nonReentrant {
        uint256 amount = token.balanceOf(address(this));
        if (amount != 0) {
            _deposit(token, amount);
            emit HouseFeePaid(address(this), address(token), amount);
        }
    }

    function _deposit(IERC20 token, uint256 amount) private {
        token.forceApprove(address(FANOUT), amount);
        require(FANOUT.depositToken(address(token), amount) == amount, "Fanout receipt mismatch");
        token.forceApprove(address(FANOUT), 0);
    }

    function harvest(address token) external { FANOUT.harvest(token); }
}
