// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * Test-only stand-ins for the Ritual precompiles and system contracts.
 *
 * `vm.etch` copies runtime code but not storage, so every mock is configured through
 * setters *after* it has been etched at its canonical address — never in a constructor.
 *
 * The two precompiles are reached with a bare `abi.encode(...)` blob rather than a
 * function call, so they answer from `fallback`. Both blobs start with a zero word, so
 * the leading four bytes are 0x00000000 and can never collide with a setter selector.
 */

/// HTTP precompile (0x0801). Returns the short-running async envelope
/// `(bytes simmedInput, bytes actualOutput)`.
contract MockHTTP {
    enum Mode {
        Ok, // well-formed envelope built from the fields below
        Reverting, // precompile call itself fails
        Unsettled, // envelope present, actualOutput empty (simulation)
        Malformed // bytes that do not decode as an envelope at all
    }

    Mode public mode;
    uint16 public status;
    bytes public body;
    string public errorMessage;

    /// Last request blob the contract sent, so tests can assert on the encoding.
    bytes public lastRequest;

    function setResponse(
        uint16 status_,
        bytes calldata body_,
        string calldata errorMessage_
    ) external {
        mode = Mode.Ok;
        status = status_;
        body = body_;
        errorMessage = errorMessage_;
    }

    function setMode(Mode mode_) external {
        mode = mode_;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        lastRequest = input;

        if (mode == Mode.Reverting) revert("executor unavailable");
        if (mode == Mode.Malformed) return hex"1234";
        if (mode == Mode.Unsettled) return abi.encode(input, bytes(""));

        bytes memory actualOutput = abi.encode(
            status,
            new string[](0),
            new string[](0),
            body,
            errorMessage
        );
        return abi.encode(input, actualOutput);
    }
}

/// jq precompile (0x0803). Reached by `staticcall`, so `fallback` only reads storage.
contract MockJQ {
    bool public parses = true;
    uint256 public value;

    function setResult(bool parses_, uint256 value_) external {
        parses = parses_;
        value = value_;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        // A wrong outputType returns ok=true with a short output, which is exactly how
        // the contract detects a parse failure.
        if (!parses) return "";
        return abi.encode(value);
    }
}

/// Scheduler system contract.
contract MockScheduler {
    struct Call {
        bytes data;
        uint32 gas;
        uint32 startBlock;
        uint32 numCalls;
        uint32 frequency;
        uint32 ttl;
        uint256 maxFeePerGas;
        address payer;
        bool cancelled;
    }

    uint256 public nextCallId = 1;
    mapping(uint256 => Call) public calls;
    mapping(address => bool) public approved;

    function schedule(
        bytes calldata data,
        uint32 gas,
        uint32 startBlock,
        uint32 numCalls,
        uint32 frequency,
        uint32 ttl,
        uint256 maxFeePerGas,
        uint256,
        uint256,
        address payer
    ) external returns (uint256 callId) {
        callId = nextCallId++;
        calls[callId] = Call({
            data: data,
            gas: gas,
            startBlock: startBlock,
            numCalls: numCalls,
            frequency: frequency,
            ttl: ttl,
            maxFeePerGas: maxFeePerGas,
            payer: payer,
            cancelled: false
        });
    }

    function cancel(uint256 callId) external {
        calls[callId].cancelled = true;
    }

    function getCallState(uint256 callId) external view returns (uint8) {
        return calls[callId].cancelled ? 3 : 1;
    }

    function approveScheduler(address schedulerContract) external {
        approved[schedulerContract] = true;
    }

    function scheduledData(
        uint256 callId
    ) external view returns (bytes memory) {
        return calls[callId].data;
    }

    /// Run a booked execution the way the real Scheduler does — as a call *from* this
    /// contract, so the callback sees the Scheduler as `msg.sender`.
    function fire(
        address target,
        uint256 executionIndex,
        uint256 marketId
    ) external {
        (bool ok, bytes memory ret) = target.call(
            abi.encodeWithSignature(
                "onScheduledResolve(uint256,uint256)",
                executionIndex,
                marketId
            )
        );
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function wasCancelled(uint256 callId) external view returns (bool) {
        return calls[callId].cancelled;
    }
}

/// RitualWallet prepaid fee escrow.
contract MockRitualWallet {
    mapping(address => uint256) public balances;
    mapping(address => uint256) public locks;

    function deposit(uint256 lockDuration) external payable {
        balances[msg.sender] += msg.value;
        locks[msg.sender] = block.number + lockDuration;
    }

    function balanceOf(address account) external view returns (uint256) {
        return balances[account];
    }

    function lockUntil(address account) external view returns (uint256) {
        return locks[account];
    }
}

/// TEEServiceRegistry executor discovery.
contract MockTEERegistry {
    address public executor;
    bool public found;
    bool public reverting;

    function setExecutor(address executor_, bool found_) external {
        executor = executor_;
        found = found_;
    }

    function setReverting(bool reverting_) external {
        reverting = reverting_;
    }

    /// `view`, because the interface declares it so and Solidity emits a STATICCALL —
    /// a mock that wrote storage here would revert inside the contract's try/catch and
    /// silently look like "no executor available".
    function pickServiceByCapability(
        uint8,
        bool,
        uint256,
        uint256
    ) external view returns (address, bool) {
        if (reverting) revert("registry unavailable");
        return (executor, found);
    }
}
