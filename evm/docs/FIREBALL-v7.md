# Delta LP Fireball successor (empty core deployed)

The v6 member controller, house routers, four editions, claims, and manifests
remain attached to the 8010-share Homecoming fanout. A new v7 or later stack
uses the Fireball fanout at `0x0a87Da84277232720e0908CC7470e3A7f925748f`.
The v7 empty core was deployed on 2026-10-04. No member was registered, no
deposit or mint was enabled, and no site binding was promoted.

| v7 contract | Address |
| --- | --- |
| Weighted NFT fee fanout | `0x377a091060d8d210887C39B67498E4Db84C466fC` |
| Split member fee router | `0x8833b14a54fE2Ab30028F35C0cBad114b4bCac1d` |
| Member controller | `0xf09232aeE5C1dAaE27b966F4f5AefEB86662f1eC` |
| NFT primary fee router | `0x8f1C87B49B26Ca664B9ED22201d929748281200a` |
| V4 hook | `0x8fA7755EC8c65954c24Fdf8AeB4C4bB568FCa540` |
| Neutral escrow factory | `0x4e70bfAd5e99c84ecBA253C99C0806d4aBFCBE6a` |
| Neutral vault | `0x81A7cfEA747f2243ef815EF6a0C38D8926695286` |

The versioned journal is `evm/deployments/4663-tokenized-v7.json`. Its seven
creation receipts cost 0.000369888431704 ETH. Independent readback confirmed
all seven runtime hashes, controller owner/reporter/keeper, router destinations,
an unconfigured NFT distributor, an empty closed vault, and unchanged v6 core
runtime hashes. The new fanout had active USDG and WETH, with its 937593 raw
USDG balance fully reserved and no unbooked balance at the verification block.

| New contract | Role |
| --- | --- |
| `SplitHouseFeeRouterFireball` | Splits member house fees 50/50. The Wizard half is atomically booked with `depositToken`; the NFT half keeps the weighted distributor. |
| `SplitFeeMemberControllerFireball` | Keeps 3% entry and 6% exit fees. Its inherited factory and future hook are fresh; the old controller remains separate. |
| `HouseFeeRouterFireball` | Books the unchanged 1% NFT primary fee and royalties in the new fanout, including native ETH through `depositETH`. |
| `DnPendingSeaDropEditionV3` | New paused editions with the new primary router and immutable Fireball Wizard address. The v6 editions remain on the old router. |

The MemberController constructor now calls an internal virtual fee identity
check. Its default implementation still requires the old 8010-share fanout;
only the Fireball subclass replaces that check. The fork test proves the
subclass can deploy and the historical controller tests still pass.

## Verified source rehearsal

From `evm/`:

```sh
forge build
forge test --match-contract FireballSuccessorsForkTest -vv
forge test --match-path test/tokenized/SplitFees.t.sol
forge test --match-path test/tokenized/MemberController.t.sol
```

The Robinhood fork test deploys all four V3 editions, the two new routers,
weighted NFT fanout and controller. It confirms launches remain gated until
all four editions are configured, USDG books the exact Wizard half, and WETH
books the exact native fee share. The old live v6 router, primary router and
edition still report the old fanout on chain.

The four edition NFT bundle has an unsigned plan at
`artifacts/nft-deployment-v7/unsigned.json`. Its 30 zero-value paused setup
calls passed a local Robinhood Anvil fork (24,473,213 gas). The plan hash is
`0x3ca1748a3fca13ce2e6d4febdef89d9ce53114ae19a56bd8c13bbbc6e4f47c44`.
No NFT setup call was broadcast.

## Site and worker cutover preview

Run `node evm/scripts/preview-v7-cutover.mjs` from the repository root. It
checks that the v6 recovery snapshots and `/legacy-v6` route are present,
matches the deployed v7 core to the unsigned NFT bundle and its fork simulation,
and renders the proposed four `strategy/*` bindings under
`artifacts/cutover-v7-preview/`. It uses no RPC, signer or production binding
write. The preview pins the Fireball Wizard fanout, new controller and vault,
and the four proposed edition addresses, but is **not publishable on its own**:
the 100-member registry and NFT setup have not been deployed.

The confirmed `publish-stack-bindings.mjs --version=v7` remains the promotion
gate. It reads deployed runtime hashes, all 100 registered members, the
configured and closed empty vault, the permanently configured NFT fanout,
the paused editions, the Fireball fee routes, and the historical v6 runtime
pins before replacing active site and keeper bindings. It leaves all
`strategy/*-v6.ts` snapshots alone. The Fly keeper now derives its private
state directory from the bound version (`/data/keeper-v7` after promotion)
and refuses an inherited `/data/keeper-v6` path. Its default is observation
mode; a site or worker image alone cannot open deposits, sales, or signing.

Keep the v6 vault and editions accessible through `/legacy-v6` throughout
cutover. Coordinate old entry closure immediately before the verified v7 site
promotion and new entry opening. Do not close the old contracts while owner
registration, NFT setup, or the v7 site release is still pending.

For a signer-free first v7 address/gas preview, run from the repository root:

```sh
node evm/scripts/deploy-members.mjs --split-fees --fireball --version=v7 --operator=0x3CacEA9579D61e6BE8C4c75C0537564761A6f8ea
```

It only estimates the first dependency; the complete dependency chain was
deployed on the Foundry fork. The script refuses `--fireball` with v6 or below
and keeps the new journal separate from v6.

## Activation gates

1. Coordinate a fresh signer lock before any remaining v7 broadcast. The
   controller owner, reporter, keeper, weighted distributor initializer, NFT
   adapter and edition owner are `0x26E8134eCC3af5cCE32f34B03E7BD2f318B25158`.
   The isolated deployer has completed the empty stack and cannot finish the
   owner-only registration and NFT configuration calls.
2. Recheck that USDG is active in the new fanout before enabling fees. A live
   read on 2026-10-04 found it active with 937593 raw USDG units deposited;
   this is a snapshot, not a deployment guarantee. An unsolicited token
   balance that is not booked could require an admin quarantine before a
   product deposit can proceed.
3. Run `register-neutral-family.mjs --version=v7` and the paused NFT bundle
   with the **owner** signer after funding their full expected gas plus margin;
   both contain owner-only configuration calls. The historical v6 registry and
   NFT bundle cost 0.004631617382404 ETH together. At the last owner balance
   check (0.004418762854 ETH), the new phase could not complete safely.
   Verify source,
   ownership, router/edition addresses, NFT metadata, and the new weighted
   distributor configuration before generating the v7 site and worker bindings.
4. Reconcile existing member deposits and minted NFT state. On 2026-10-04,
   the v6 vault reported 1,930,000 raw USDG units pending and the $1 edition
   had 49 minted NFTs. Keep v6 claims and revenue live on their original route.
   The site source now pins the historical v6 vault, four editions, fee fanout,
   and receipt contracts behind `/legacy-v6`; it offers vault refunds and NFT
   account payout recovery. Release and verify that route before promoting the
   singleton v7 bindings. The v7 binding publisher must not rewrite any
   `*-v6.ts` snapshot.
