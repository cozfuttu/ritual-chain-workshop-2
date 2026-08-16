// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {RitualPredict} from "./RitualPredict.sol";
import {RitualChain} from "./ritual/RitualChain.sol";
import {
    MockHTTPPrecompile,
    MockJQPrecompile,
    MockRitualWallet,
    MockScheduler,
    MockTEEServiceRegistry
} from "./mocks/RitualMocks.sol";

abstract contract RitualPredictTestBase is Test {
    uint256 internal constant BLOCK_TIME_MS = 250;
    address internal constant EXECUTOR = address(0xE1);

    RitualPredict internal predict;
    MockScheduler internal scheduler;
    MockRitualWallet internal ritualWallet;
    MockTEEServiceRegistry internal registry;
    MockHTTPPrecompile internal http;
    MockJQPrecompile internal jq;

    address internal alice;
    address internal bob;
    address internal carol;

    function setUp() public virtual {
        _installMocks();

        scheduler = MockScheduler(payable(RitualChain.SCHEDULER));
        ritualWallet = MockRitualWallet(RitualChain.RITUAL_WALLET);
        registry = MockTEEServiceRegistry(RitualChain.TEE_SERVICE_REGISTRY);
        http = MockHTTPPrecompile(RitualChain.HTTP_PRECOMPILE);
        jq = MockJQPrecompile(RitualChain.JQ_PRECOMPILE);

        registry.setExecutor(EXECUTOR, true);
        http.setResponse(200, bytes('{"price":4000}'), "");
        jq.setResult(4_000);

        predict = new RitualPredict(BLOCK_TIME_MS);

        alice = makeAddr("alice");
        bob = makeAddr("bob");
        carol = makeAddr("carol");
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        vm.deal(carol, 100 ether);
    }

    function _installMocks() internal {
        MockScheduler schedulerImpl = new MockScheduler();
        MockRitualWallet walletImpl = new MockRitualWallet();
        MockTEEServiceRegistry registryImpl = new MockTEEServiceRegistry();
        MockHTTPPrecompile httpImpl = new MockHTTPPrecompile();
        MockJQPrecompile jqImpl = new MockJQPrecompile();

        vm.etch(RitualChain.SCHEDULER, address(schedulerImpl).code);
        vm.etch(RitualChain.RITUAL_WALLET, address(walletImpl).code);
        vm.etch(RitualChain.TEE_SERVICE_REGISTRY, address(registryImpl).code);
        vm.etch(RitualChain.HTTP_PRECOMPILE, address(httpImpl).code);
        vm.etch(RitualChain.JQ_PRECOMPILE, address(jqImpl).code);
    }

    function _params() internal pure returns (RitualPredict.NewMarket memory p) {
        p = RitualPredict.NewMarket({
            question: "Will ETH be at least $4,000?",
            oracleUrl: "https://oracle.example/eth",
            jsonPath: ".price",
            target: 4_000,
            comparator: RitualPredict.Comparator.GTE,
            bettingSeconds: 30,
            resolveDelaySeconds: 15
        });
    }

    function _createMarket() internal returns (uint256) {
        return predict.createMarket(_params());
    }

    function _bet(address bettor, uint256 marketId, bool isYes, uint256 amount) internal {
        vm.prank(bettor);
        predict.bet{value: amount}(marketId, isYes);
    }

    function _rollToResolve(uint256 marketId) internal {
        RitualPredict.Market memory market = predict.getMarket(marketId);
        vm.roll(market.resolveBlock);
    }

    function _executeAttempt(uint256 marketId, uint256 executionIndex) internal {
        RitualPredict.Market memory market = predict.getMarket(marketId);
        uint256 scheduledBlock = market.resolveBlock + executionIndex * predict.RETRY_INTERVAL_BLOCKS();
        if (block.number < scheduledBlock) vm.roll(scheduledBlock);
        scheduler.execute(market.scheduleId, executionIndex);
    }

    function _expectedHttpInput(string memory oracleUrl) internal pure returns (bytes memory) {
        return abi.encode(
            EXECUTOR,
            new bytes[](0),
            uint256(100),
            new bytes[](0),
            bytes(""),
            oracleUrl,
            uint8(1),
            new string[](0),
            new string[](0),
            bytes(""),
            uint256(0),
            uint8(0),
            false
        );
    }
}

contract RitualPredictCreationTest is RitualPredictTestBase {
    function test_ConstructorRejectsZeroBlockTime() public {
        vm.expectRevert(RitualPredict.BadDuration.selector);
        new RitualPredict(0);
    }

    function test_ConstructorApprovesCanonicalScheduler() public view {
        assertTrue(scheduler.approvals(address(predict), RitualChain.SCHEDULER));
    }

    function test_CreateMarketStoresRuleAndBooksExactSchedule() public {
        uint256 creationBlock = block.number;
        uint256 marketId = _createMarket();
        RitualPredict.Market memory market = predict.getMarket(marketId);
        MockScheduler.ScheduledCall memory scheduled = scheduler.getCall(market.scheduleId);

        assertEq(marketId, 1);
        assertEq(market.id, 1);
        assertEq(market.creator, address(this));
        assertEq(market.question, "Will ETH be at least $4,000?");
        assertEq(market.oracleUrl, "https://oracle.example/eth");
        assertEq(market.jsonPath, ".price");
        assertEq(market.target, 4_000);
        assertEq(uint8(market.comparator), uint8(RitualPredict.Comparator.GTE));
        assertEq(market.closeBlock, creationBlock + 120);
        assertEq(market.resolveBlock, creationBlock + 180);
        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Open));

        assertEq(scheduled.caller, address(predict));
        assertEq(scheduled.gasLimit, predict.RESOLVE_GAS_LIMIT());
        assertEq(scheduled.startBlock, market.resolveBlock);
        assertEq(scheduled.numCalls, predict.MAX_ATTEMPTS());
        assertEq(scheduled.frequency, predict.RETRY_INTERVAL_BLOCKS());
        assertEq(scheduled.ttl, predict.SCHEDULER_TTL_BLOCKS());
        assertGe(scheduled.maxFeePerGas, predict.MIN_MAX_FEE_PER_GAS());
        assertEq(scheduled.maxPriorityFeePerGas, 0);
        assertEq(scheduled.value, 0);
        assertEq(scheduled.payer, address(predict));
        assertEq(uint8(scheduled.state), uint8(MockScheduler.CallState.Scheduled));

        bytes memory expectedData = abi.encodeWithSelector(predict.onScheduledResolve.selector, uint256(0), marketId);
        assertEq(scheduled.data, expectedData);
    }

    function test_CreateMarketRoundsDurationsUpToWholeBlocks() public {
        RitualPredict rounded = new RitualPredict(333);
        uint256 start = block.number;
        uint256 marketId = rounded.createMarket(_params());
        RitualPredict.Market memory market = rounded.getMarket(marketId);

        assertEq(market.closeBlock, start + 91); // ceil(30,000 / 333)
        assertEq(market.resolveBlock, start + 91 + 46); // ceil(15,000 / 333)
    }

    function test_CreateMarketRejectsEmptyStrings() public {
        RitualPredict.NewMarket memory p = _params();
        p.question = "";
        vm.expectRevert(RitualPredict.EmptyString.selector);
        predict.createMarket(p);

        p = _params();
        p.oracleUrl = "";
        vm.expectRevert(RitualPredict.EmptyString.selector);
        predict.createMarket(p);

        p = _params();
        p.jsonPath = "";
        vm.expectRevert(RitualPredict.EmptyString.selector);
        predict.createMarket(p);
    }

    function test_CreateMarketRejectsUnsafeDurationsWithoutOverflowing() public {
        RitualPredict.NewMarket memory p = _params();
        p.bettingSeconds = 29;
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(p);

        p = _params();
        p.resolveDelaySeconds = 14;
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(p);

        p = _params();
        p.bettingSeconds = 1 days;
        p.resolveDelaySeconds = 15;
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(p);

        p = _params();
        p.bettingSeconds = type(uint256).max;
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(p);
    }

    function test_CreateMarketRejectsResolutionBlockBeyondSchedulerUint32() public {
        vm.roll(uint256(type(uint32).max) - 100);
        vm.expectRevert(RitualPredict.BadDuration.selector);
        predict.createMarket(_params());
    }

    function test_GetMarketsReturnsNewestFirstAndDerivesClosedView() public {
        uint256 first = _createMarket();
        RitualPredict.NewMarket memory secondParams = _params();
        secondParams.question = "Second market";
        uint256 second = predict.createMarket(secondParams);

        RitualPredict.Market[] memory markets = predict.getMarkets();
        assertEq(markets.length, 2);
        assertEq(markets[0].id, second);
        assertEq(markets[1].id, first);

        vm.roll(markets[1].closeBlock);
        RitualPredict.Market memory closed = predict.getMarket(first);
        assertEq(uint8(closed.state), uint8(RitualPredict.MarketState.Closed));
    }

    function test_UnknownMarketViewsRevert() public {
        vm.expectRevert(RitualPredict.UnknownMarket.selector);
        predict.getMarket(99);

        vm.expectRevert(RitualPredict.UnknownMarket.selector);
        predict.stakesOf(99, alice);
    }
}

contract RitualPredictBettingTest is RitualPredictTestBase {
    function test_BetsAccumulatePerSideAndExposeClaimPreview() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        _bet(alice, marketId, true, 2 ether);
        _bet(alice, marketId, false, 4 ether);

        RitualPredict.Market memory market = predict.getMarket(marketId);
        (uint256 yes, uint256 no, bool settled, uint256 claimable) = predict.stakesOf(marketId, alice);

        assertEq(market.totalYes, 3 ether);
        assertEq(market.totalNo, 4 ether);
        assertEq(yes, 3 ether);
        assertEq(no, 4 ether);
        assertFalse(settled);
        assertEq(claimable, 0);
    }

    function test_BetRejectsZeroUnknownAndClosedMarkets() public {
        uint256 marketId = _createMarket();

        vm.prank(alice);
        vm.expectRevert(RitualPredict.ZeroStake.selector);
        predict.bet(marketId, true);

        vm.prank(alice);
        vm.expectRevert(RitualPredict.UnknownMarket.selector);
        predict.bet{value: 1 ether}(99, true);

        RitualPredict.Market memory market = predict.getMarket(marketId);
        vm.roll(market.closeBlock);
        vm.prank(alice);
        vm.expectRevert(RitualPredict.BettingClosed.selector);
        predict.bet{value: 1 ether}(marketId, true);
    }
}

contract RitualPredictResolutionTest is RitualPredictTestBase {
    function test_OnlySchedulerCanResolve() public {
        uint256 marketId = _createMarket();
        vm.expectRevert(RitualPredict.OnlyScheduler.selector);
        predict.onScheduledResolve(0, marketId);
    }

    function test_SuccessfulResolutionUsesExactHttpAbiAndCancelsRetries() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 2 ether);
        _bet(bob, marketId, false, 1 ether);

        bytes memory expectedInput = _expectedHttpInput("https://oracle.example/eth");
        vm.expectCall(RitualChain.HTTP_PRECOMPILE, expectedInput);
        _executeAttempt(marketId, 0);

        RitualPredict.Market memory market = predict.getMarket(marketId);
        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Resolved));
        assertEq(uint8(market.outcome), uint8(RitualPredict.Outcome.Yes));
        assertEq(market.observedValue, 4_000);
        assertEq(market.attempts, 1);
        assertEq(http.lastInput(), expectedInput);
        assertEq(scheduler.getCallState(market.scheduleId), uint8(MockScheduler.CallState.Cancelled));
    }

    function test_AllComparatorsHaveExactBoundarySemantics() public {
        _assertOutcome(RitualPredict.Comparator.GT, 4_000, RitualPredict.Outcome.No);
        _assertOutcome(RitualPredict.Comparator.GTE, 4_000, RitualPredict.Outcome.Yes);
        _assertOutcome(RitualPredict.Comparator.LT, 4_000, RitualPredict.Outcome.No);
        _assertOutcome(RitualPredict.Comparator.LTE, 4_000, RitualPredict.Outcome.Yes);
    }

    function _assertOutcome(RitualPredict.Comparator comparator, uint256 observed, RitualPredict.Outcome expected)
        private
    {
        RitualPredict.NewMarket memory p = _params();
        p.comparator = comparator;
        uint256 marketId = predict.createMarket(p);
        _bet(alice, marketId, true, 1 ether);
        _bet(bob, marketId, false, 1 ether);
        jq.setResult(observed);
        _executeAttempt(marketId, 0);
        assertEq(uint8(predict.getMarket(marketId).outcome), uint8(expected));
    }

    function test_NoExecutorRetriesThenInvalidatesAndRefunds() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 2 ether);
        registry.setExecutor(address(0), false);

        _executeAttempt(marketId, 0);
        RitualPredict.Market memory first = predict.getMarket(marketId);
        assertEq(uint8(first.state), uint8(RitualPredict.MarketState.Resolving));
        assertEq(first.attempts, 1);

        _executeAttempt(marketId, 1);
        _executeAttempt(marketId, 2);
        RitualPredict.Market memory last = predict.getMarket(marketId);
        assertEq(uint8(last.state), uint8(RitualPredict.MarketState.Invalid));
        assertEq(last.attempts, 3);
        assertEq(last.invalidReason, "no HTTP executor available");

        (,,, uint256 claimable) = predict.stakesOf(marketId, alice);
        assertEq(claimable, 2 ether);
    }

    function test_RegistryRevertBecomesRetryableFailure() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        registry.setSelectionReverts(true);

        _executeAttempt(marketId, 0);
        RitualPredict.Market memory market = predict.getMarket(marketId);
        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Resolving));
        assertEq(market.attempts, 1);
    }

    function test_HttpFailureCanRecoverOnNextScheduledAttempt() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        _bet(bob, marketId, false, 1 ether);
        http.setResponse(503, bytes("unavailable"), "");

        _executeAttempt(marketId, 0);
        assertEq(uint8(predict.getMarket(marketId).state), uint8(RitualPredict.MarketState.Resolving));

        http.setResponse(200, bytes('{"price":4100}'), "");
        jq.setResult(4_100);
        _executeAttempt(marketId, 1);

        RitualPredict.Market memory market = predict.getMarket(marketId);
        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Resolved));
        assertEq(market.attempts, 2);
        assertEq(market.observedValue, 4_100);
    }

    function test_ExecutorErrorIsNotMisclassifiedAsNo() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        _bet(bob, marketId, false, 1 ether);
        http.setResponse(0, bytes(""), "executor timeout");

        _executeAttempt(marketId, 0);
        _executeAttempt(marketId, 1);
        _executeAttempt(marketId, 2);

        RitualPredict.Market memory market = predict.getMarket(marketId);
        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Invalid));
        assertEq(uint8(market.outcome), uint8(RitualPredict.Outcome.Unresolved));
        assertEq(market.invalidReason, "executor timeout");
    }

    function test_MalformedAndUnsettledHttpOutputsNeverRevertCallback() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);

        http.setMode(MockHTTPPrecompile.Mode.MalformedEnvelope);
        _executeAttempt(marketId, 0);
        http.setMode(MockHTTPPrecompile.Mode.EmptyActualOutput);
        _executeAttempt(marketId, 1);
        http.setMode(MockHTTPPrecompile.Mode.MalformedResponse);
        _executeAttempt(marketId, 2);

        RitualPredict.Market memory market = predict.getMarket(marketId);
        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Invalid));
        assertEq(market.attempts, 3);
        assertEq(market.invalidReason, "malformed HTTP response");
    }

    function test_HttpAndJqFailuresRemainRetryableUntilFinalAttempt() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        _bet(bob, marketId, false, 1 ether);

        http.setMode(MockHTTPPrecompile.Mode.RevertCall);
        _executeAttempt(marketId, 0);
        http.setResponse(200, bytes('{"price":4000}'), "");
        jq.setEmptyResult(true);
        _executeAttempt(marketId, 1);

        jq.setCallReverts(true);
        _executeAttempt(marketId, 2);

        RitualPredict.Market memory market = predict.getMarket(marketId);
        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Invalid));
        assertEq(market.attempts, 3);
    }

    function test_EmptyWinningSideInvalidatesButRecordsOracleResult() public {
        uint256 marketId = _createMarket();
        _bet(bob, marketId, false, 3 ether);
        jq.setResult(5_000); // YES, but nobody backed YES

        _executeAttempt(marketId, 0);
        RitualPredict.Market memory market = predict.getMarket(marketId);

        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Invalid));
        assertEq(uint8(market.outcome), uint8(RitualPredict.Outcome.Yes));
        assertEq(market.observedValue, 5_000);
        assertEq(market.invalidReason, "winning side has no stake");
        (,,, uint256 claimable) = predict.stakesOf(marketId, bob);
        assertEq(claimable, 3 ether);
    }

    function test_DuplicateAndOutOfRangeExecutionIndexesAreIdempotent() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        registry.setExecutor(address(0), false);
        _executeAttempt(marketId, 0);

        registry.setExecutor(EXECUTOR, true);
        _executeAttempt(marketId, 0); // duplicate must not resolve
        RitualPredict.Market memory afterDuplicate = predict.getMarket(marketId);
        assertEq(afterDuplicate.attempts, 1);
        assertEq(uint8(afterDuplicate.state), uint8(RitualPredict.MarketState.Resolving));

        vm.prank(RitualChain.SCHEDULER);
        predict.onScheduledResolve(99, marketId);
        assertEq(predict.getMarket(marketId).attempts, 1);
    }

    function test_CancellationFailureCannotRollBackFinalResolution() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        _bet(bob, marketId, false, 1 ether);
        scheduler.setCancelReverts(true);

        _executeAttempt(marketId, 0);
        RitualPredict.Market memory market = predict.getMarket(marketId);
        assertEq(uint8(market.state), uint8(RitualPredict.MarketState.Resolved));
        assertEq(market.attempts, 1);
    }
}

contract RejectingBettor {
    RitualPredict private immutable _predict;

    constructor(RitualPredict predict_) {
        _predict = predict_;
    }

    function bet(uint256 marketId, bool isYes) external payable {
        _predict.bet{value: msg.value}(marketId, isYes);
    }

    function claim(uint256 marketId) external {
        _predict.claimWinnings(marketId);
    }

    receive() external payable {
        revert("reject payout");
    }
}

contract RitualPredictSettlementTest is RitualPredictTestBase {
    function test_WinnersPullProportionalSharesWithoutLoops() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        _bet(bob, marketId, true, 3 ether);
        _bet(carol, marketId, false, 4 ether);
        _executeAttempt(marketId, 0);

        (,,, uint256 aliceClaimable) = predict.stakesOf(marketId, alice);
        (,,, uint256 bobClaimable) = predict.stakesOf(marketId, bob);
        assertEq(aliceClaimable, 2 ether);
        assertEq(bobClaimable, 6 ether);

        uint256 aliceBefore = alice.balance;
        vm.prank(alice);
        predict.claimWinnings(marketId);
        assertEq(alice.balance - aliceBefore, 2 ether);

        uint256 bobBefore = bob.balance;
        vm.prank(bob);
        predict.claimWinnings(marketId);
        assertEq(bob.balance - bobBefore, 6 ether);
        assertEq(address(predict).balance, 0);
    }

    function test_LoserAndDoubleClaimAreRejected() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);
        _bet(bob, marketId, false, 1 ether);
        _executeAttempt(marketId, 0);

        vm.prank(bob);
        vm.expectRevert(RitualPredict.NothingToClaim.selector);
        predict.claimWinnings(marketId);

        vm.prank(alice);
        predict.claimWinnings(marketId);
        vm.prank(alice);
        vm.expectRevert(RitualPredict.AlreadySettled.selector);
        predict.claimWinnings(marketId);
    }

    function test_PayoutUsesChecksEffectsInteractionsAndRollsBackOnFailure() public {
        uint256 marketId = _createMarket();
        RejectingBettor rejector = new RejectingBettor(predict);
        vm.deal(address(rejector), 1 ether);
        rejector.bet{value: 1 ether}(marketId, true);
        _bet(bob, marketId, false, 1 ether);
        _executeAttempt(marketId, 0);

        vm.expectRevert(RitualPredict.TransferFailed.selector);
        rejector.claim(marketId);
        (,, bool alreadySettled, uint256 claimable) = predict.stakesOf(marketId, address(rejector));
        assertFalse(alreadySettled);
        assertEq(claimable, 2 ether);
    }

    function test_InvalidMarketRefundsBothSidesExactlyOnce() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 2 ether);
        _bet(alice, marketId, false, 3 ether);
        registry.setExecutor(address(0), false);
        _executeAttempt(marketId, 0);
        _executeAttempt(marketId, 1);
        _executeAttempt(marketId, 2);

        uint256 before = alice.balance;
        vm.prank(alice);
        predict.claimRefund(marketId);
        assertEq(alice.balance - before, 5 ether);

        vm.prank(alice);
        vm.expectRevert(RitualPredict.AlreadySettled.selector);
        predict.claimRefund(marketId);

        vm.prank(carol);
        vm.expectRevert(RitualPredict.NothingToClaim.selector);
        predict.claimRefund(marketId);
    }

    function test_ClaimsRequireMatchingTerminalState() public {
        uint256 marketId = _createMarket();
        _bet(alice, marketId, true, 1 ether);

        vm.prank(alice);
        vm.expectRevert(RitualPredict.NotResolved.selector);
        predict.claimWinnings(marketId);

        vm.prank(alice);
        vm.expectRevert(RitualPredict.NotInvalid.selector);
        predict.claimRefund(marketId);
    }

    function test_FundExecutionCreditsContractAndExtendsLock() public {
        predict.fundExecution{value: 0.5 ether}(1_000);
        assertEq(predict.executionBalance(), 0.5 ether);
        uint256 firstLock = ritualWallet.lockUntil(address(predict));
        assertEq(firstLock, block.number + 1_000);

        predict.fundExecution{value: 0.25 ether}(10);
        assertEq(predict.executionBalance(), 0.75 ether);
        assertEq(ritualWallet.lockUntil(address(predict)), firstLock);

        vm.expectRevert(RitualPredict.ZeroStake.selector);
        predict.fundExecution(1_000);
    }
}
