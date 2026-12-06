// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title QflipLedger
/// @notice Public log of coin flips and draws whose outcome comes from a quantum random source
///         (IBM Quantum job, or a named public QRNG as fallback). Holds no funds and charges no fee.
/// @dev Anyone may open a request. Only the keeper may fulfill it, once. The keeper writes the
///      outcome together with the source job ID, the backend name and the bit offset used inside
///      that job's results, so anyone can re-derive the outcome from the public job data.
contract QflipLedger {
    uint8 public constant KIND_FLIP = 0;
    uint8 public constant KIND_DRAW = 1;

    struct Req {
        address sender;
        uint8 kind;
        bool fulfilled;
        uint64 requestedAt;
        bytes32 listHash;
    }

    address public owner;
    address public keeper;
    uint256 public nextId;
    mapping(uint256 => Req) public requests;

    event Requested(uint256 indexed id, address indexed sender, bytes32 listHash, uint8 kind);
    /// @param result  flip: 0 = heads, 1 = tails. draw: zero-based winner index in the list behind listHash.
    /// @param jobId   source job identifier as ASCII, right-padded with zeros (IBM job IDs are 20 chars).
    /// @param backend source backend as ASCII (e.g. "ibm_torino" or "qrng:<provider>").
    /// @param bitOffset index of the first bit consumed from that job's result bitstream.
    event Fulfilled(uint256 indexed id, uint256 result, bytes32 jobId, bytes32 backend, uint64 bitOffset);
    event KeeperChanged(address indexed keeper);
    event OwnerChanged(address indexed owner);

    error NotKeeper();
    error NotOwner();
    error BadKind();
    error UnknownRequest();
    error AlreadyFulfilled();
    error BadResult();
    error ZeroAddress();

    constructor(address keeper_) {
        if (keeper_ == address(0)) revert ZeroAddress();
        owner = msg.sender;
        keeper = keeper_;
        emit OwnerChanged(msg.sender);
        emit KeeperChanged(keeper_);
    }

    /// @notice Open a flip (kind 0, listHash may be zero) or a draw (kind 1, listHash = keccak256 of the entry list).
    function request(bytes32 listHash, uint8 kind) external returns (uint256 id) {
        if (kind > KIND_DRAW) revert BadKind();
        id = nextId++;
        requests[id] = Req(msg.sender, kind, false, uint64(block.timestamp), listHash);
        emit Requested(id, msg.sender, listHash, kind);
    }

    function fulfill(uint256 id, uint256 result, bytes32 jobId, bytes32 backend, uint64 bitOffset) external {
        if (msg.sender != keeper) revert NotKeeper();
        if (id >= nextId) revert UnknownRequest();
        Req storage r = requests[id];
        if (r.fulfilled) revert AlreadyFulfilled();
        if (r.kind == KIND_FLIP && result > 1) revert BadResult();
        r.fulfilled = true;
        emit Fulfilled(id, result, jobId, backend, bitOffset);
    }

    function setKeeper(address keeper_) external {
        if (msg.sender != owner) revert NotOwner();
        if (keeper_ == address(0)) revert ZeroAddress();
        keeper = keeper_;
        emit KeeperChanged(keeper_);
    }

    function transferOwnership(address owner_) external {
        if (msg.sender != owner) revert NotOwner();
        if (owner_ == address(0)) revert ZeroAddress();
        owner = owner_;
        emit OwnerChanged(owner_);
    }
}
