// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract MockScheduler {
    struct Call {
        address target;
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
        uint8 state;
    }

    uint256 public nextCallId = 1;
    uint256 public lastCancelled;
    mapping(uint256 => Call) public calls;
    mapping(address => mapping(address => bool)) public approvals;

    event Scheduled(uint256 indexed callId, address indexed target);
    event Cancelled(uint256 indexed callId);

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
        callId = nextCallId++;
        calls[callId] = Call({
            target: msg.sender,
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
            state: 0
        });
        emit Scheduled(callId, msg.sender);
    }

    function cancel(uint256 callId) external {
        lastCancelled = callId;
        calls[callId].state = 3;
        emit Cancelled(callId);
    }

    function getCallState(uint256 callId) external view returns (uint8) {
        return calls[callId].state;
    }

    function execute(uint256 callId, uint256 executionIndex) external {
        Call storage scheduled = calls[callId];
        bytes memory data = scheduled.data;
        assembly {
            mstore(add(data, 36), executionIndex)
        }
        (bool ok, bytes memory reason) = scheduled.target.call(data);
        if (!ok) {
            assembly {
                revert(add(reason, 32), mload(reason))
            }
        }
    }
}

contract MockRitualWallet {
    mapping(address => uint256) public balanceOf;
    mapping(address => uint256) public lockUntil;

    function deposit(uint256 lockDuration) external payable {
        balanceOf[msg.sender] += msg.value;
        lockUntil[msg.sender] = block.number + lockDuration;
    }
}

contract MockTEEServiceRegistry {
    address[] public executors;
    bool public found = true;

    function setExecutors(address[] calldata executors_) external {
        delete executors;
        for (uint256 i = 0; i < executors_.length; i++) {
            executors.push(executors_[i]);
        }
    }

    function setFound(bool found_) external {
        found = found_;
    }

    function pickServiceByCapability(
        uint8 capability,
        bool checkValidity,
        uint256 seed,
        uint256 maxProbes
    ) external view returns (address teeAddress, bool ok) {
        require(capability == 0, "bad capability");
        require(checkValidity, "validity not checked");
        require(maxProbes == 8, "bad probes");
        if (!found || executors.length == 0) return (address(0), false);
        return (executors[seed % executors.length], true);
    }
}

contract MockHttpPrecompile {
    uint16 public status = 200;
    bytes public body = bytes('{"price":4000}');
    string public errorMessage;
    bool public failCall;
    bool public malformed;

    address public lastExecutor;
    string public lastUrl;
    uint8 public lastMethod;
    uint256 public lastTtl;

    function setResponse(
        uint16 status_,
        bytes calldata body_,
        string calldata errorMessage_
    ) external {
        status = status_;
        body = body_;
        errorMessage = errorMessage_;
        failCall = false;
        malformed = false;
    }

    function setFailCall(bool failCall_) external {
        failCall = failCall_;
    }

    function setMalformed(bool malformed_) external {
        malformed = malformed_;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        if (failCall) revert("mock http failed");
        address executor;
        uint256 ttl;
        uint256 method;
        assembly {
            executor := shr(96, calldataload(input.offset))
            ttl := calldataload(add(input.offset, 64))
            method := calldataload(add(input.offset, 192))
        }
        lastExecutor = executor;
        lastTtl = ttl;
        lastMethod = uint8(method);

        if (malformed) return bytes("malformed");

        string[] memory headerKeys = new string[](0);
        string[] memory headerValues = new string[](0);
        bytes memory actualOutput = abi.encode(
            status,
            headerKeys,
            headerValues,
            body,
            errorMessage
        );
        return abi.encode(input, actualOutput);
    }
}

contract MockJqPrecompile {
    uint256 public value = 4000;
    bool public fail;

    function setResult(uint256 value_, bool fail_) external {
        value = value_;
        fail = fail_;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        (, , uint8 outputType) = abi.decode(input, (string, string, uint8));
        if (fail || outputType != 1) return bytes("");
        return abi.encode(value);
    }
}
