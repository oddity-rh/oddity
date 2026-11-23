// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Vernier ForecastLedger
/// @notice Append-only hourly Merkle roots of Vernier forecasts, posted before markets settle.
/// Leaves: keccak256(keccak256(abi.encode(uint64 hour, bytes32 conditionId, uint16 fairBps, uint16 crowdBps))).
/// Pairs are hashed in sorted order (OpenZeppelin MerkleProof compatible).
/// Holds no funds: no payable, no token transfers, no approvals.
contract ForecastLedger {
    struct Seal {
        bytes32 root;
        uint32 count;
        uint64 sealedAt;
    }

    address public owner;
    address public sealer;
    uint64 public latestHour;
    uint64 public totalEpochs;
    uint64 public totalForecasts;
    mapping(uint64 => Seal) private _seals;

    event EpochSealed(uint64 indexed hour, bytes32 root, uint32 count);
    event SealerChanged(address indexed sealer);
    event OwnerChanged(address indexed owner);

    error NotOwner();
    error NotSealer();
    error AlreadySealed();
    error BadHour();

    constructor(address sealer_) {
        owner = msg.sender;
        sealer = sealer_;
        emit OwnerChanged(msg.sender);
        emit SealerChanged(sealer_);
    }

    function sealEpoch(uint64 hour, bytes32 root, uint32 count) external {
        if (msg.sender != sealer) revert NotSealer();
        if (hour % 3600 != 0 || hour > block.timestamp) revert BadHour();
        if (_seals[hour].sealedAt != 0) revert AlreadySealed();
        _seals[hour] = Seal(root, count, uint64(block.timestamp));
        if (hour > latestHour) latestHour = hour;
        totalEpochs += 1;
        totalForecasts += count;
        emit EpochSealed(hour, root, count);
    }

    function getSeal(uint64 hour) external view returns (Seal memory) {
        return _seals[hour];
    }

    function verify(uint64 hour, bytes32 conditionId, uint16 fairBps, uint16 crowdBps, bytes32[] calldata proof) external view returns (bool) {
        bytes32 h = keccak256(bytes.concat(keccak256(abi.encode(hour, conditionId, fairBps, crowdBps))));
        for (uint256 i = 0; i < proof.length; i++) {
            bytes32 p = proof[i];
            h = h < p ? keccak256(abi.encodePacked(h, p)) : keccak256(abi.encodePacked(p, h));
        }
        return h == _seals[hour].root && _seals[hour].sealedAt != 0;
    }

    function setSealer(address s) external {
        if (msg.sender != owner) revert NotOwner();
        sealer = s;
        emit SealerChanged(s);
    }

    function transferOwnership(address o) external {
        if (msg.sender != owner) revert NotOwner();
        owner = o;
        emit OwnerChanged(o);
    }
}
