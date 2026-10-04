// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IWrappedEther} from "./HouseFeeRouter.sol";
import {IFireballProtocolFanout, IFireballCore} from "./HouseFeeRouterFireball.sol";
import {IWeightedNftFeeFanout} from "./SplitHouseFeeRouter.sol";

/// Fresh 50/50 member house-fee route. The Wizard half is pulled and booked by
/// Fireball in the same transaction; the NFT half retains v6 distributor rules.
contract SplitHouseFeeRouterFireball is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant EXPECTED_FANOUT = 0x0a87Da84277232720e0908CC7470e3A7f925748f;
    address public constant EXPECTED_FIREBALL = 0xF0545dA454A0b0A18D956d0d8Bd356CC100ef0B9;
    address public constant EXPECTED_USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    IWrappedEther public constant WETH = IWrappedEther(0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73);
    IFireballProtocolFanout public immutable FANOUT;
    IWeightedNftFeeFanout public immutable nftFanout;
    mapping(address => bool) public oddCarry;

    event HouseFeeSplit(address indexed source, address indexed token, uint256 wizards, uint256 nfts);

    constructor(IFireballProtocolFanout recipient, IWeightedNftFeeFanout nftRecipient) {
        require(block.chainid == 4663 && address(recipient) == EXPECTED_FANOUT, "Wrong chain or fanout");
        require(address(recipient).code.length != 0 && address(nftRecipient).code.length != 0, "Missing dependency");
        require(
            recipient.fireball() == EXPECTED_FIREBALL && recipient.weth() == address(WETH)
                && recipient.registeredCount() != 0 && recipient.isAssetActive(address(WETH))
                && recipient.isAssetActive(EXPECTED_USDG)
                && IFireballCore(EXPECTED_FIREBALL).fanout() == address(recipient),
            "Fireball identity mismatch"
        );
        require(nftRecipient.tokenCount() == 40_000 && nftRecipient.totalWeight() == 180_000, "NFT weights mismatch");
        FANOUT = recipient;
        nftFanout = nftRecipient;
    }

    function pay(IERC20 token, uint256 amount) external nonReentrant {
        require(amount != 0, "Zero fee");
        uint256 beforeBalance = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        require(token.balanceOf(address(this)) - beforeBalance == amount, "Unsupported transfer tax");
        _split(msg.sender, token, amount);
    }

    function payNative() external payable nonReentrant { _native(msg.sender, msg.value); }
    receive() external payable nonReentrant { _native(msg.sender, msg.value); }

    function _native(address source, uint256 amount) private {
        require(amount != 0, "Zero fee");
        uint256 beforeBalance = WETH.balanceOf(address(this));
        WETH.deposit{value: amount}();
        require(WETH.balanceOf(address(this)) - beforeBalance == amount, "WETH amount mismatch");
        _split(source, IERC20(address(WETH)), amount);
    }

    function flush(IERC20 token) external nonReentrant {
        uint256 amount = token.balanceOf(address(this));
        if (amount != 0) _split(address(this), token, amount);
    }

    function _split(address source, IERC20 token, uint256 amount) private {
        require(nftFanout.configured(), "NFT collections not configured");
        uint256 wizards = amount / 2;
        if (amount % 2 != 0) {
            if (oddCarry[address(token)]) ++wizards;
            oddCarry[address(token)] = !oddCarry[address(token)];
        }
        if (wizards != 0) {
            token.forceApprove(address(FANOUT), wizards);
            require(FANOUT.depositToken(address(token), wizards) == wizards, "Fanout receipt mismatch");
            token.forceApprove(address(FANOUT), 0);
        }
        uint256 nfts = amount - wizards;
        if (nfts != 0) {
            uint256 beforeBalance = token.balanceOf(address(nftFanout));
            token.safeTransfer(address(nftFanout), nfts);
            require(token.balanceOf(address(nftFanout)) - beforeBalance == nfts, "Unsupported transfer tax");
        }
        emit HouseFeeSplit(source, address(token), wizards, nfts);
    }

    function harvest(address token) external {
        FANOUT.harvest(token);
        nftFanout.harvest(token);
    }
}
