// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MemberController} from "./MemberController.sol";
import {ILighterL1} from "./LighterSeriesAccount.sol";
import {SplitHouseFeeRouterFireball} from "./SplitHouseFeeRouterFireball.sol";
import {IFireballProtocolFanout, IFireballCore} from "./HouseFeeRouterFireball.sol";

/// New 3% / 6% member policy, with the same 50/50 house split as v6.
/// Existing controllers and requests remain attached to their old fee route.
contract SplitFeeMemberControllerFireball is MemberController {
    using SafeERC20 for IERC20;

    address public constant FIREBALL_FANOUT = 0x0a87Da84277232720e0908CC7470e3A7f925748f;
    address public constant FIREBALL = 0xF0545dA454A0b0A18D956d0d8Bd356CC100ef0B9;
    address public constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    SplitHouseFeeRouterFireball public immutable feeRouter;

    constructor(
        IERC20 asset, ILighterL1 venue, address admin, address reporter_, address keeper_,
        SplitHouseFeeRouterFireball router
    ) MemberController(asset, venue, admin, reporter_, keeper_) {
        require(address(router).code.length != 0, "Fee router missing");
        require(address(router.FANOUT()) == FIREBALL_FANOUT, "Wizards mismatch");
        feeRouter = router;
    }

    function _checkFeeDestination() internal view override {
        IFireballProtocolFanout fanout = IFireballProtocolFanout(FIREBALL_FANOUT);
        require(
            FIREBALL_FANOUT.code.length != 0 && fanout.fireball() == FIREBALL && fanout.weth() == WETH
                && fanout.registeredCount() != 0 && IFireballCore(FIREBALL).fanout() == FIREBALL_FANOUT,
            "Fireball identity mismatch"
        );
    }

    function ENTRY_FEE_BPS() public pure override returns (uint256) { return 300; }
    function EXIT_FEE_BPS() public pure override returns (uint256) { return 600; }
    function FEE_FANOUT() public view override returns (address) { return address(feeRouter); }
    function feesReady() public view override returns (bool) { return feeRouter.nftFanout().configured(); }

    function _payHouseFee(uint256 amount) internal override {
        usdg.forceApprove(address(feeRouter), amount);
        feeRouter.pay(usdg, amount);
        usdg.forceApprove(address(feeRouter), 0);
    }
}
