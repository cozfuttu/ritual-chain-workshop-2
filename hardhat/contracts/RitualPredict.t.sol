// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";

import {RitualPredict} from "./RitualPredict.sol";
import {RitualChain} from "./ritual/RitualChain.sol";
import {MockHTTP, MockJQ, MockScheduler, MockRitualWallet, MockTEERegistry} from "./mocks/RitualMocks.sol";

/**
 * Unit tests for RitualPredict.
 *
 * The Ritual precompiles and system contracts do not exist on the simulated chain, so
 * each one is `vm.etch`ed at its canonical address from `contracts/mocks`. No network
 * access and no funded account are needed.
 */
contract RitualPredictTest is Test {
    /// Mirrors the 13-field HTTP request layout, so a test can decode what the
    /// contract actually sent to 0x0801.
    struct HttpRequest {
        address executor;
        bytes[] encryptedSecrets;
        uint256 ttl;
        bytes[] secretSignatures;
        bytes userPublicKey;
        string url;
        uint8 method;
        string[] headerKeys;
        string[] headerValues;
        bytes body;
        uint256 dkmsKeyIndex;
        uint8 dkmsKeyFormat;
        bool piiEnabled;
    }

    RitualPredict predict;

    MockHTTP http;
    MockJQ jq;
    MockScheduler scheduler;
    MockRitualWallet ritualWallet;
    MockTEERegistry registry;

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");
    address executor = makeAddr("executor");

    uint256 constant BLOCK_TIME_MS = 195;

    function setUp() public {
        vm.etch(RitualChain.HTTP_PRECOMPILE, address(new MockHTTP()).code);
        vm.etch(RitualChain.JQ_PRECOMPILE, address(new MockJQ()).code);
        vm.etch(RitualChain.SCHEDULER, address(new MockScheduler()).code);
        vm.etch(
            RitualChain.RITUAL_WALLET,
            address(new MockRitualWallet()).code
        );
        vm.etch(
            RitualChain.TEE_SERVICE_REGISTRY,
            address(new MockTEERegistry()).code
        );

        http = MockHTTP(RitualChain.HTTP_PRECOMPILE);
        jq = MockJQ(RitualChain.JQ_PRECOMPILE);
        scheduler = MockScheduler(RitualChain.SCHEDULER);
        ritualWallet = MockRitualWallet(payable(RitualChain.RITUAL_WALLET));
        registry = MockTEERegistry(RitualChain.TEE_SERVICE_REGISTRY);

        // Happy path by default; individual tests degrade one piece at a time.
        registry.setExecutor(executor, true);
        http.setResponse(200, bytes('{"price":4200}'), "");
        jq.setResult(true, 4200);

        // Well clear of the deadlines every market in here books.
        vm.roll(10_000);
        predict = new RitualPredict(BLOCK_TIME_MS);

        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        vm.deal(carol, 100 ether);
    }

    // ───────────────────────────── Helpers ──────────────────────────────

    function _params()
        internal
        pure
        returns (RitualPredict.NewMarket memory p)
    {
        p = RitualPredict.NewMarket({
            question: "Will ETH/USD be at least $4,000 when this market resolves?",
            oracleUrl: "https://oracle.example/api/oracle/eth",
            jsonPath: ".price",
            target: 4000,
            comparator: RitualPredict.Comparator.GTE,
            bettingSeconds: 180,
            resolveDelaySeconds: 60
        });
    }

    function _create() internal returns (uint256 marketId) {
        marketId = predict.createMarket(_params());
    }

    /// Roll to the market's resolve block and run one Scheduler execution.
    function _fire(uint256 marketId, uint256 executionIndex) internal {
        RitualPredict.Market memory m = predict.getMarket(marketId);
        if (block.number < m.resolveBlock) vm.roll(m.resolveBlock);
        vm.prank(RitualChain.SCHEDULER);
        predict.onScheduledResolve(executionIndex, marketId);
    }

    /// Run every booked attempt, `RETRY_INTERVAL_BLOCKS` apart.
    function _fireAllAttempts(uint256 marketId) internal {
        for (uint256 i = 0; i < predict.MAX_ATTEMPTS(); i++) {
            _fire(marketId, i);
            vm.roll(block.number + predict.RETRY_INTERVAL_BLOCKS());
        }
    }

    function _callbackArgs(
        bytes memory data
    ) internal pure returns (bytes4 selector, uint256 a, uint256 b) {
        assembly {
            selector := mload(add(data, 32))
            a := mload(add(data, 36))
            b := mload(add(data, 68))
        }
    }

    // ────────────────────────── createMarket ────────────────────────────

    function test_CreateMarket_assignsSequentialIds() public {
        assertEq(_create(), 1);
        assertEq(_create(), 2);
        assertEq(predict.marketCount(), 2);
    }

    function test_CreateMarket_ordersCloseThenResolveBlock() public {
        uint256 id = _create();
        RitualPredict.Market memory m = predict.getMarket(id);

        assertGt(m.closeBlock, block.number, "betting must stay open");
        assertGt(m.resolveBlock, m.closeBlock, "resolve must follow close");
        // 180s and 60s at 195ms per block.
        assertEq(uint256(m.closeBlock), block.number + 923);
        assertEq(uint256(m.resolveBlock), block.number + 923 + 307);
    }

    function test_CreateMarket_storesTheResolutionRule() public {
        uint256 id = _create();
        RitualPredict.Market memory m = predict.getMarket(id);

        assertEq(m.creator, address(this));
        assertEq(m.oracleUrl, "https://oracle.example/api/oracle/eth");
        assertEq(m.jsonPath, ".price");
        assertEq(m.target, 4000);
        assertEq(uint8(m.comparator), uint8(RitualPredict.Comparator.GTE));
        assertEq(uint8(m.state), uint8(RitualPredict.MarketState.Open));
        assertEq(uint8(m.outcome), uint8(RitualPredict.Outcome.Unresolved));
    }

    function test_CreateMarket_booksEveryRetryUpFront() public {
        uint256 id = _create();
        RitualPredict.Market memory m = predict.getMarket(id);

        (
            ,
            uint32 gas,
            uint32 startBlock,
            uint32 numCalls,
            uint32 frequency,
            uint32 ttl,
            uint256 maxFeePerGas,
            address payer,

        ) = scheduler.calls(m.scheduleId);

        assertEq(startBlock, uint32(m.resolveBlock));
        assertEq(numCalls, predict.MAX_ATTEMPTS());
        assertEq(frequency, predict.RETRY_INTERVAL_BLOCKS());
        assertEq(ttl, predict.SCHEDULER_TTL_BLOCKS());
        assertEq(gas, predict.RESOLVE_GAS_LIMIT());
        assertEq(payer, address(predict), "the market pays for itself");
        assertGe(maxFeePerGas, predict.MIN_MAX_FEE_PER_GAS());
    }

    function test_CreateMarket_encodesCallbackWithPlaceholderIndex() public {
        uint256 id = _create();
        RitualPredict.Market memory m = predict.getMarket(id);

        (bytes4 selector, uint256 placeholder, uint256 encodedId) = _callbackArgs(
            scheduler.scheduledData(m.scheduleId)
        );

        assertEq(selector, RitualPredict.onScheduledResolve.selector);
        assertEq(placeholder, 0, "Scheduler overwrites bytes 4-35");
        assertEq(encodedId, id);
    }

    function test_CreateMarket_revertsOnEmptyQuestion() public {
        RitualPredict.NewMarket memory p = _params();
        p.question = "";
        vm.expectRevert(RitualPredict.EmptyString.selector);
        predict.createMarket(p);
    }

    function test_CreateMarket_revertsOnEmptyOracleUrl() public {
        RitualPredict.NewMarket memory p = _params();
        p.oracleUrl = "";
        vm.expectRevert(RitualPredict.EmptyString.selector);
        predict.createMarket(p);
    }

    function test_CreateMarket_revertsOnEmptyJsonPath() public {
        RitualPredict.NewMarket memory p = _params();
        p.jsonPath = "";
        vm.expectRevert(RitualPredict.EmptyString.selector);
        predict.createMarket(p);
    }

    function test_CreateMarket_revertsOnShortBettingWindow() public {
        RitualPredict.NewMarket memory p = _params();
        p.bettingSeconds = predict.MIN_BETTING_SECONDS() - 1;
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(p);
    }

    function test_CreateMarket_revertsOnShortResolveDelay() public {
        RitualPredict.NewMarket memory p = _params();
        p.resolveDelaySeconds = predict.MIN_RESOLVE_DELAY_SECONDS() - 1;
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(p);
    }

    function test_CreateMarket_revertsWhenLongerThanTheCap() public {
        RitualPredict.NewMarket memory p = _params();
        p.bettingSeconds = predict.MAX_MARKET_SECONDS();
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(p);
    }

    function test_CreateMarket_revertsOnAnAbsurdDuration() public {
        RitualPredict.NewMarket memory p = _params();
        p.bettingSeconds = type(uint256).max;
        // BadDuration, not an arithmetic panic from summing the two legs.
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(p);
    }

    function test_GetMarket_revertsForUnknownId() public {
        vm.expectRevert(RitualPredict.UnknownMarket.selector);
        predict.getMarket(99);
    }

    function test_GetMarket_reportsClosedOnceBettingEnds() public {
        uint256 id = _create();
        RitualPredict.Market memory m = predict.getMarket(id);
        vm.roll(m.closeBlock);

        assertEq(
            uint8(predict.getMarket(id).state),
            uint8(RitualPredict.MarketState.Closed)
        );
    }

    // ───────────────────────────── betting ──────────────────────────────

    function test_Bet_tracksStakePerSide() public {
        uint256 id = _create();

        vm.prank(alice);
        predict.bet{value: 1 ether}(id, true);
        vm.prank(bob);
        predict.bet{value: 3 ether}(id, false);

        RitualPredict.Market memory m = predict.getMarket(id);
        assertEq(m.totalYes, 1 ether);
        assertEq(m.totalNo, 3 ether);
        assertEq(predict.yesStake(id, alice), 1 ether);
        assertEq(predict.noStake(id, bob), 3 ether);
    }

    function test_Bet_revertsOnZeroStake() public {
        uint256 id = _create();
        vm.prank(alice);
        vm.expectRevert(RitualPredict.ZeroStake.selector);
        predict.bet{value: 0}(id, true);
    }

    function test_Bet_revertsOnceTheWindowClosed() public {
        uint256 id = _create();
        vm.roll(predict.getMarket(id).closeBlock);

        vm.prank(alice);
        vm.expectRevert(RitualPredict.BettingClosed.selector);
        predict.bet{value: 1 ether}(id, true);
    }

    // ──────────────────────── resolution: guards ────────────────────────

    function test_Resolve_revertsForAnyoneButTheScheduler() public {
        uint256 id = _create();
        vm.roll(predict.getMarket(id).resolveBlock);

        vm.prank(alice);
        vm.expectRevert(RitualPredict.OnlyScheduler.selector);
        predict.onScheduledResolve(0, id);
    }

    function test_Resolve_ignoresUnknownMarket() public {
        vm.prank(RitualChain.SCHEDULER);
        predict.onScheduledResolve(0, 42); // must not revert
    }

    function test_Resolve_ignoresExecutionBeforeResolveBlock() public {
        uint256 id = _create();

        vm.prank(RitualChain.SCHEDULER);
        predict.onScheduledResolve(0, id);

        RitualPredict.Market memory m = predict.getMarket(id);
        assertEq(m.attempts, 0, "an early wake-up must not burn an attempt");
    }

    function test_Resolve_ignoresAlreadyResolvedMarket() public {
        uint256 id = _createFundedMarket();
        _fire(id, 0);
        assertEq(
            uint8(predict.getMarket(id).state),
            uint8(RitualPredict.MarketState.Resolved)
        );

        // A leftover execution lands after settlement: the callback is idempotent.
        _fire(id, 1);
        RitualPredict.Market memory m = predict.getMarket(id);
        assertEq(m.attempts, 1);
        assertEq(uint8(m.state), uint8(RitualPredict.MarketState.Resolved));
    }

    // ─────────────────────── resolution: happy path ─────────────────────

    function _createFundedMarket() internal returns (uint256 id) {
        id = _create();
        vm.prank(alice);
        predict.bet{value: 1 ether}(id, true);
        vm.prank(bob);
        predict.bet{value: 3 ether}(id, false);
    }

    function test_Resolve_yesWhenObservedMeetsTarget() public {
        uint256 id = _createFundedMarket();
        jq.setResult(true, 4200); // 4200 >= 4000

        _fire(id, 0);

        RitualPredict.Market memory m = predict.getMarket(id);
        assertEq(uint8(m.outcome), uint8(RitualPredict.Outcome.Yes));
        assertEq(uint8(m.state), uint8(RitualPredict.MarketState.Resolved));
        assertEq(m.observedValue, 4200);
        assertEq(m.attempts, 1);
    }

    function test_Resolve_noWhenObservedMissesTarget() public {
        uint256 id = _createFundedMarket();
        jq.setResult(true, 3900); // 3900 < 4000

        _fire(id, 0);

        RitualPredict.Market memory m = predict.getMarket(id);
        assertEq(uint8(m.outcome), uint8(RitualPredict.Outcome.No));
        assertEq(uint8(m.state), uint8(RitualPredict.MarketState.Resolved));
        assertEq(m.observedValue, 3900);
    }

    function test_Resolve_cancelsTheRemainingExecutions() public {
        uint256 id = _createFundedMarket();
        uint256 scheduleId = predict.getMarket(id).scheduleId;

        _fire(id, 0);

        assertTrue(scheduler.wasCancelled(scheduleId));
    }

    function test_Resolve_sendsAWellFormedGetRequest() public {
        uint256 id = _createFundedMarket();
        _fire(id, 0);

        // The contract encodes 13 loose values, which is the tuple body only. Decoding
        // into a dynamic struct expects a leading offset word, so put one back.
        HttpRequest memory r = abi.decode(
            bytes.concat(abi.encode(uint256(0x20)), http.lastRequest()),
            (HttpRequest)
        );

        assertEq(r.executor, executor, "executor comes from the registry");
        assertEq(r.url, "https://oracle.example/api/oracle/eth");
        assertEq(r.method, RitualChain.HTTP_GET);
        assertEq(r.ttl, predict.HTTP_TTL_BLOCKS());
        assertEq(r.encryptedSecrets.length, 0);
        assertEq(r.secretSignatures.length, 0);
        assertEq(r.userPublicKey.length, 0);
        assertEq(r.headerKeys.length, 0);
        assertEq(r.headerValues.length, 0);
        assertEq(r.body.length, 0, "GET carries no body");
        assertEq(r.dkmsKeyIndex, 0);
        assertFalse(r.piiEnabled);
    }

    // ───────────────────── resolution: failure modes ────────────────────

    function test_Resolve_failsWhenNoExecutorIsRegistered() public {
        uint256 id = _createFundedMarket();
        registry.setExecutor(address(0), false);

        _fire(id, 0);

        RitualPredict.Market memory m = predict.getMarket(id);
        assertEq(uint8(m.state), uint8(RitualPredict.MarketState.Resolving));
        assertEq(m.attempts, 1);
    }

    function test_Resolve_failsWhenTheRegistryReverts() public {
        uint256 id = _createFundedMarket();
        registry.setReverting(true);

        _fire(id, 0);

        assertEq(
            uint8(predict.getMarket(id).state),
            uint8(RitualPredict.MarketState.Resolving)
        );
    }

    function test_Resolve_failsWhenThePrecompileReverts() public {
        uint256 id = _createFundedMarket();
        http.setMode(MockHTTP.Mode.Reverting);

        _fire(id, 0);

        assertEq(predict.getMarket(id).attempts, 1);
        assertEq(
            uint8(predict.getMarket(id).outcome),
            uint8(RitualPredict.Outcome.Unresolved)
        );
    }

    function test_Resolve_failsOnUnsettledAsyncOutput() public {
        uint256 id = _createFundedMarket();
        http.setMode(MockHTTP.Mode.Unsettled);

        _fire(id, 0);

        assertEq(
            uint8(predict.getMarket(id).state),
            uint8(RitualPredict.MarketState.Resolving)
        );
    }

    function test_Resolve_failsOnMalformedEnvelope() public {
        uint256 id = _createFundedMarket();
        http.setMode(MockHTTP.Mode.Malformed);

        _fire(id, 0);

        assertEq(
            uint8(predict.getMarket(id).state),
            uint8(RitualPredict.MarketState.Resolving)
        );
    }

    function test_Resolve_failsOnNon200Status() public {
        uint256 id = _createFundedMarket();
        http.setResponse(503, bytes('{"price":4200}'), "");

        _fire(id, 0);

        assertEq(
            uint8(predict.getMarket(id).outcome),
            uint8(RitualPredict.Outcome.Unresolved)
        );
    }

    function test_Resolve_failsOnEmptyBody() public {
        uint256 id = _createFundedMarket();
        http.setResponse(200, bytes(""), "");

        _fire(id, 0);

        assertEq(predict.getMarket(id).attempts, 1);
    }

    function test_Resolve_failsWhenTheExecutorReportsAnError() public {
        uint256 id = _createFundedMarket();
        http.setResponse(200, bytes('{"price":4200}'), "dns lookup failed");

        _fire(id, 0);

        assertEq(
            uint8(predict.getMarket(id).outcome),
            uint8(RitualPredict.Outcome.Unresolved)
        );
    }

    function test_Resolve_failsWhenJqCannotParse() public {
        uint256 id = _createFundedMarket();
        jq.setResult(false, 0);

        _fire(id, 0);

        assertEq(
            uint8(predict.getMarket(id).state),
            uint8(RitualPredict.MarketState.Resolving)
        );
    }

    function test_Resolve_invalidatesAfterEveryAttemptFails() public {
        uint256 id = _createFundedMarket();
        http.setMode(MockHTTP.Mode.Reverting);

        _fireAllAttempts(id);

        RitualPredict.Market memory m = predict.getMarket(id);
        assertEq(m.attempts, predict.MAX_ATTEMPTS());
        assertEq(uint8(m.state), uint8(RitualPredict.MarketState.Invalid));
        assertEq(
            uint8(m.outcome),
            uint8(RitualPredict.Outcome.Unresolved),
            "a failed read is never a NO"
        );
    }

    function test_Resolve_invalidatesWhenNobodyBackedTheWinner() public {
        uint256 id = _create();
        vm.prank(alice);
        predict.bet{value: 1 ether}(id, true); // YES only
        jq.setResult(true, 3900); // resolves NO

        _fire(id, 0);

        RitualPredict.Market memory m = predict.getMarket(id);
        assertEq(uint8(m.outcome), uint8(RitualPredict.Outcome.No));
        assertEq(uint8(m.state), uint8(RitualPredict.MarketState.Invalid));
        assertEq(m.observedValue, 3900, "the observation is still recorded");
    }

    // ───────────────────────────── payouts ──────────────────────────────

    function test_ClaimWinnings_paysTheWholePoolToTheWinningSide() public {
        uint256 id = _createFundedMarket(); // alice 1 YES, bob 3 NO
        jq.setResult(true, 4200); // YES wins
        _fire(id, 0);

        uint256 before = alice.balance;
        vm.prank(alice);
        predict.claimWinnings(id);

        assertEq(alice.balance - before, 4 ether, "sole winner takes the pool");
    }

    function test_ClaimWinnings_splitsProportionally() public {
        uint256 id = _create();
        vm.prank(alice);
        predict.bet{value: 1 ether}(id, true);
        vm.prank(carol);
        predict.bet{value: 3 ether}(id, true);
        vm.prank(bob);
        predict.bet{value: 4 ether}(id, false);

        jq.setResult(true, 4200); // YES wins; pool 8, winning side 4
        _fire(id, 0);

        uint256 aliceBefore = alice.balance;
        uint256 carolBefore = carol.balance;

        vm.prank(alice);
        predict.claimWinnings(id);
        vm.prank(carol);
        predict.claimWinnings(id);

        assertEq(alice.balance - aliceBefore, 2 ether); // 1 * 8 / 4
        assertEq(carol.balance - carolBefore, 6 ether); // 3 * 8 / 4
    }

    function test_ClaimWinnings_revertsForTheLosingSide() public {
        uint256 id = _createFundedMarket();
        jq.setResult(true, 4200); // YES wins, bob backed NO
        _fire(id, 0);

        vm.prank(bob);
        vm.expectRevert(RitualPredict.NothingToClaim.selector);
        predict.claimWinnings(id);
    }

    function test_ClaimWinnings_revertsBeforeResolution() public {
        uint256 id = _createFundedMarket();

        vm.prank(alice);
        vm.expectRevert(RitualPredict.NotResolved.selector);
        predict.claimWinnings(id);
    }

    function test_ClaimWinnings_revertsOnSecondClaim() public {
        uint256 id = _createFundedMarket();
        jq.setResult(true, 4200);
        _fire(id, 0);

        vm.startPrank(alice);
        predict.claimWinnings(id);
        vm.expectRevert(RitualPredict.AlreadySettled.selector);
        predict.claimWinnings(id);
        vm.stopPrank();
    }

    function test_ClaimRefund_returnsStakesFromAnInvalidMarket() public {
        uint256 id = _createFundedMarket();
        http.setMode(MockHTTP.Mode.Reverting);
        _fireAllAttempts(id);

        uint256 aliceBefore = alice.balance;
        uint256 bobBefore = bob.balance;

        vm.prank(alice);
        predict.claimRefund(id);
        vm.prank(bob);
        predict.claimRefund(id);

        assertEq(alice.balance - aliceBefore, 1 ether);
        assertEq(bob.balance - bobBefore, 3 ether);
        assertEq(address(predict).balance, 0, "the pool is fully returned");
    }

    function test_ClaimRefund_revertsOnAResolvedMarket() public {
        uint256 id = _createFundedMarket();
        jq.setResult(true, 4200);
        _fire(id, 0);

        vm.prank(alice);
        vm.expectRevert(RitualPredict.NotInvalid.selector);
        predict.claimRefund(id);
    }

    function test_StakesOf_reportsWhatIsClaimable() public {
        uint256 id = _createFundedMarket();
        jq.setResult(true, 4200);
        _fire(id, 0);

        (uint256 yes, uint256 no, bool alreadySettled, uint256 claimable) = predict
            .stakesOf(id, alice);

        assertEq(yes, 1 ether);
        assertEq(no, 0);
        assertFalse(alreadySettled);
        assertEq(claimable, 4 ether);
    }

    // ──────────────────────── execution funding ─────────────────────────

    function test_FundExecution_depositsIntoTheRitualWallet() public {
        predict.fundExecution{value: 2 ether}(500);

        assertEq(predict.executionBalance(), 2 ether);
        assertEq(ritualWallet.balanceOf(address(predict)), 2 ether);
    }

    function test_FundExecution_revertsOnZero() public {
        vm.expectRevert(RitualPredict.ZeroStake.selector);
        predict.fundExecution{value: 0}(500);
    }
}
