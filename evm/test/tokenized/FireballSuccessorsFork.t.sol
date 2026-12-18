// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {WeightedNftFeeFanout} from "../../src/tokenized/WeightedNftFeeFanout.sol";
import {IWeightedNftFeeFanout} from "../../src/tokenized/SplitHouseFeeRouter.sol";
import {HouseFeeRouterFireball, IFireballProtocolFanout} from "../../src/tokenized/HouseFeeRouterFireball.sol";
import {SplitHouseFeeRouterFireball} from "../../src/tokenized/SplitHouseFeeRouterFireball.sol";
import {SplitFeeMemberControllerFireball} from "../../src/tokenized/SplitFeeMemberControllerFireball.sol";
import {ILighterL1} from "../../src/tokenized/LighterSeriesAccount.sol";
import {DnPendingSeaDropEditionV3} from "../../src/nft/DnPendingSeaDropEditionV3.sol";
import {IDnPendingMintAdapter} from "../../src/nft/IDnPendingMintAdapter.sol";
import {INftHouseFees} from "../../src/nft/NftMintInterfaces.sol";

interface IFireballTotals {
    function totalDeposited(address token) external view returns (uint256);
}

contract EmptyPendingAdapter {
    function receiptToken() external pure returns (address) {
        return 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    }
}

contract FireballSuccessorsForkTest is Test {
    address constant FANOUT = 0x0a87Da84277232720e0908CC7470e3A7f925748f;
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant LIGHTER = 0x94bAB9693Ba2f6358507eFfcbd372b0660AFfF9d;
    address constant OLD_FANOUT = 0x1b88A6c6516FD2918905186F21Bb9F5CaA1a15c8;

    WeightedNftFeeFanout nfts;
    HouseFeeRouterFireball primary;
    SplitHouseFeeRouterFireball split;
    SplitFeeMemberControllerFireball controller;

    function setUp() public {
        vm.createSelectFork("robinhood");
        assertEq(block.chainid, 4663);
        nfts = new WeightedNftFeeFanout(address(this));
        primary = new HouseFeeRouterFireball(IFireballProtocolFanout(FANOUT));
        split = new SplitHouseFeeRouterFireball(IFireballProtocolFanout(FANOUT), IWeightedNftFeeFanout(address(nfts)));
        controller = new SplitFeeMemberControllerFireball(
            IERC20(USDG), ILighterL1(LIGHTER), address(this), address(this), address(this), split
        );
    }

    function testVersionedContractsAndLaunchGate() public {
        assertEq(address(primary.FANOUT()), FANOUT);
        assertEq(address(split.FANOUT()), FANOUT);
        assertEq(controller.FEE_FANOUT(), address(split));
        assertEq(controller.ENTRY_FEE_BPS(), 300);
        assertEq(controller.EXIT_FEE_BPS(), 600);
        assertFalse(controller.feesReady());
        assertEq(nfts.initializer(), address(this));

        vm.expectRevert();
        new HouseFeeRouterFireball(IFireballProtocolFanout(OLD_FANOUT));

        _configureEditions();
        assertTrue(controller.feesReady());
        assertEq(nfts.initializer(), address(0));
    }

    function testUsdgAndEthBookExactlyToNewFanout() public {
        _configureEditions();
        uint256 usdgAmount = 1_000_001;
        vm.prank(LIGHTER);
        IERC20(USDG).transfer(address(this), usdgAmount);
        IERC20(USDG).approve(address(split), usdgAmount);
        uint256 beforeUsdg = IFireballTotals(FANOUT).totalDeposited(USDG);
        split.pay(IERC20(USDG), usdgAmount);
        assertEq(IFireballTotals(FANOUT).totalDeposited(USDG) - beforeUsdg, 500_000);
        assertEq(IERC20(USDG).balanceOf(address(nfts)), 500_001);
        nfts.harvest(USDG);
        (uint256 received,,) = nfts.distributions(USDG);
        assertEq(received, 500_001);

        vm.deal(address(this), 2 ether);
        uint256 beforeWeth = IFireballTotals(FANOUT).totalDeposited(WETH);
        split.payNative{value: 1 ether}();
        assertEq(IFireballTotals(FANOUT).totalDeposited(WETH) - beforeWeth, 0.5 ether);
        assertEq(IERC20(WETH).balanceOf(address(nfts)), 0.5 ether);
        primary.payNative{value: 0.1 ether}();
        assertEq(IFireballTotals(FANOUT).totalDeposited(WETH) - beforeWeth, 0.6 ether);
    }

    function _configureEditions() private {
        EmptyPendingAdapter adapter = new EmptyPendingAdapter();
        uint256[4] memory weights = [uint256(1), 2, 5, 10];
        address[4] memory editions;
        for (uint256 i; i < 4; ++i) {
            DnPendingSeaDropEditionV3 edition = new DnPendingSeaDropEditionV3(
                "Fireball Money Doubler", "DLP", weights[i], address(this),
                IDnPendingMintAdapter(address(adapter)), INftHouseFees(address(primary))
            );
            assertEq(edition.WIZARDS(), FANOUT);
            assertTrue(edition.paused());
            assertEq(edition.totalMinted(), 0);
            editions[i] = address(edition);
        }
        nfts.configure(editions);
    }
}
