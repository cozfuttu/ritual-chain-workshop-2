// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * Stateful stand-ins for Ritual's system contracts and precompiles.
 *
 * Tests copy each runtime to its canonical address with `vm.etch`, then configure it
 * through the setters below. Keeping the addresses canonical means the production
 * contract is tested without adding dependency-injection hooks that do not exist on
 * Ritual Chain.
 */

contract MockScheduler {
    enum CallState {
        Scheduled,
        Executing,
        Completed,
        Cancelled,
        Expired
    }

    struct ScheduledCall {
        address caller;
        bytes data;
        uint32 gasLimit;
        uint32 startBlock;
        uint32 numCalls;
        uint32 frequency;
        uint32 ttl;
        uint256 maxFeePerGas;
        uint256 maxPriorityFeePerGas;
        uint256 value;
        address payer;
        CallState state;
    }

    uint256 public nextCallId;
    bool public cancelReverts;
    mapping(address => mapping(address => bool)) public approvals;
    mapping(uint256 => ScheduledCall) private _calls;

    function approveScheduler(address schedulerContract) external {
        approvals[msg.sender][schedulerContract] = true;
    }

    function schedule(
        bytes calldata data,
        uint32 gasLimit,
        uint32 startBlock,
        uint32 numCalls,
        uint32 frequency,
        uint32 ttl,
        uint256 maxFeePerGas,
        uint256 maxPriorityFeePerGas,
        uint256 value,
        address payer
    ) external returns (uint256 callId) {
        require(startBlock > block.number, "start block must be future");
        require(numCalls > 0, "numCalls is zero");
        require(frequency > 0, "frequency is zero");

        callId = ++nextCallId;
        _calls[callId] = ScheduledCall({
            caller: msg.sender,
            data: data,
            gasLimit: gasLimit,
            startBlock: startBlock,
            numCalls: numCalls,
            frequency: frequency,
            ttl: ttl,
            maxFeePerGas: maxFeePerGas,
            maxPriorityFeePerGas: maxPriorityFeePerGas,
            value: value,
            payer: payer,
            state: CallState.Scheduled
        });
    }

    function cancel(uint256 callId) external {
        if (cancelReverts) revert("cancel unavailable");
        ScheduledCall storage call_ = _calls[callId];
        require(msg.sender == call_.caller, "not schedule owner");
        call_.state = CallState.Cancelled;
    }

    function getCallState(uint256 callId) external view returns (uint8) {
        return uint8(_calls[callId].state);
    }

    function getCall(uint256 callId) external view returns (ScheduledCall memory) {
        return _calls[callId];
    }

    function setCancelReverts(bool enabled) external {
        cancelReverts = enabled;
    }

    /// Simulates Scheduler execution, including bytes 4-35 execution-index injection.
    function execute(uint256 callId, uint256 executionIndex) external {
        ScheduledCall storage call_ = _calls[callId];
        require(call_.caller != address(0), "unknown call");
        require(call_.state == CallState.Scheduled, "call is not scheduled");
        require(block.number >= call_.startBlock, "too early");
        require(executionIndex < call_.numCalls, "bad execution index");

        call_.state = CallState.Executing;
        bytes memory data = call_.data;
        assembly {
            mstore(add(data, 36), executionIndex)
        }

        (bool ok, bytes memory result) = call_.caller.call{gas: call_.gasLimit, value: call_.value}(data);
        if (!ok) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }

        // The callback may cancel its remaining retries after a terminal result.
        if (call_.state == CallState.Cancelled) return;
        call_.state = executionIndex + 1 >= call_.numCalls ? CallState.Completed : CallState.Scheduled;
    }

    receive() external payable {}
}

contract MockRitualWallet {
    mapping(address => uint256) private _balances;
    mapping(address => uint256) private _lockUntil;

    function deposit(uint256 lockDuration) external payable {
        require(msg.value > 0, "zero deposit");
        _balances[msg.sender] += msg.value;
        uint256 candidate = block.number + lockDuration;
        if (candidate > _lockUntil[msg.sender]) {
            _lockUntil[msg.sender] = candidate;
        }
    }

    function balanceOf(address account) external view returns (uint256) {
        return _balances[account];
    }

    function lockUntil(address account) external view returns (uint256) {
        return _lockUntil[account];
    }
}

contract MockTEEServiceRegistry {
    address public executor;
    bool public found;
    bool public selectionReverts;

    function setExecutor(address executor_, bool found_) external {
        executor = executor_;
        found = found_;
    }

    function setSelectionReverts(bool enabled) external {
        selectionReverts = enabled;
    }

    function pickServiceByCapability(uint8 capability, bool checkValidity, uint256, uint256 maxProbes)
        external
        view
        returns (address teeAddress, bool wasFound)
    {
        require(!selectionReverts, "registry unavailable");
        require(capability == 0, "wrong capability");
        require(checkValidity, "validity not checked");
        require(maxProbes == 8, "wrong probe count");
        return (executor, found);
    }
}

contract MockHTTPPrecompile {
    enum Mode {
        Success,
        RevertCall,
        MalformedEnvelope,
        EmptyActualOutput,
        MalformedResponse
    }

    Mode public mode;
    uint16 public status;
    bytes public body;
    string public errorMessage;
    bytes public lastInput;

    function setResponse(uint16 status_, bytes calldata body_, string calldata errorMessage_) external {
        status = status_;
        body = body_;
        errorMessage = errorMessage_;
        mode = Mode.Success;
    }

    function setMode(Mode mode_) external {
        mode = mode_;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        if (mode == Mode.RevertCall) revert("HTTP failed");
        if (mode == Mode.MalformedEnvelope) return hex"1234";
        if (mode == Mode.EmptyActualOutput) {
            return abi.encode(input, bytes(""));
        }
        if (mode == Mode.MalformedResponse) {
            return abi.encode(input, hex"1234");
        }

        lastInput = input;
        string[] memory empty = new string[](0);
        bytes memory response = abi.encode(status, empty, empty, body, errorMessage);
        return abi.encode(input, response);
    }
}

contract MockJQPrecompile {
    uint256 public value;
    bool public callReverts;
    bool public emptyResult;

    function setResult(uint256 value_) external {
        value = value_;
        callReverts = false;
        emptyResult = false;
    }

    function setCallReverts(bool enabled) external {
        callReverts = enabled;
    }

    function setEmptyResult(bool enabled) external {
        emptyResult = enabled;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        if (callReverts) revert("jq failed");
        (,, uint8 outputType) = abi.decode(input, (string, string, uint8));
        require(outputType == 1, "wrong output type");
        if (emptyResult) return bytes("");
        return abi.encode(value);
    }
}
