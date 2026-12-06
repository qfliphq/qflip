// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "forge-std/Test.sol";
import "../src/QflipLedger.sol";

contract QflipLedgerTest is Test {
    QflipLedger l;
    address keeper = address(0xBEEF);
    address alice = address(0xA11CE);

    event Requested(uint256 indexed id, address indexed sender, bytes32 listHash, uint8 kind);
    event Fulfilled(uint256 indexed id, uint256 result, bytes32 jobId, bytes32 backend, uint64 bitOffset);

    function setUp() public {
        l = new QflipLedger(keeper);
    }

    function test_flowFlip() public {
        vm.expectEmit(true, true, false, true);
        emit Requested(0, alice, bytes32(0), 0);
        vm.prank(alice);
        uint256 id = l.request(bytes32(0), 0);
        assertEq(id, 0);
        vm.expectEmit(true, false, false, true);
        emit Fulfilled(0, 1, "d1abc2defg3hij4klmn0", "ibm_torino", 42);
        vm.prank(keeper);
        l.fulfill(0, 1, "d1abc2defg3hij4klmn0", "ibm_torino", 42);
        (, , bool done, , ) = l.requests(0);
        assertTrue(done);
    }

    function test_onlyKeeper() public {
        l.request(0, 0);
        vm.expectRevert(QflipLedger.NotKeeper.selector);
        vm.prank(alice);
        l.fulfill(0, 0, 0, 0, 0);
    }

    function test_noDoubleFulfill() public {
        l.request(0, 0);
        vm.startPrank(keeper);
        l.fulfill(0, 0, 0, 0, 0);
        vm.expectRevert(QflipLedger.AlreadyFulfilled.selector);
        l.fulfill(0, 1, 0, 0, 0);
    }

    function test_unknown() public {
        vm.expectRevert(QflipLedger.UnknownRequest.selector);
        vm.prank(keeper);
        l.fulfill(0, 0, 0, 0, 0);
    }

    function test_badKind() public {
        vm.expectRevert(QflipLedger.BadKind.selector);
        l.request(0, 2);
    }

    function test_drawAllowsIndex() public {
        l.request(keccak256("list"), 1);
        vm.prank(keeper);
        l.fulfill(0, 777, 0, 0, 0);
    }

    function test_admin() public {
        vm.expectRevert(QflipLedger.NotOwner.selector);
        vm.prank(alice);
        l.setKeeper(alice);
        l.setKeeper(alice);
        assertEq(l.keeper(), alice);
        vm.expectRevert(QflipLedger.ZeroAddress.selector);
        l.setKeeper(address(0));
        l.transferOwnership(alice);
        vm.expectRevert(QflipLedger.NotOwner.selector);
        l.setKeeper(keeper);
    }

    function test_noFunds() public {
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        (bool ok, ) = address(l).call{value: 1}("");
        assertFalse(ok);
    }

    function testFuzz_flipResult(uint256 result, address who) public {
        vm.prank(who);
        uint256 id = l.request(0, 0);
        vm.prank(keeper);
        if (result > 1) {
            vm.expectRevert(QflipLedger.BadResult.selector);
            l.fulfill(id, result, 0, 0, 0);
        } else {
            l.fulfill(id, result, 0, 0, 0);
        }
    }

    function testFuzz_idsSequential(uint8 n, bytes32 h, uint8 kind) public {
        kind = kind % 2;
        for (uint256 i; i < n; i++) {
            assertEq(l.request(h, kind), i);
        }
        assertEq(l.nextId(), n);
    }

    function testFuzz_strangerCannotFulfill(address who, uint256 result) public {
        vm.assume(who != keeper);
        l.request(0, 1);
        vm.prank(who);
        vm.expectRevert(QflipLedger.NotKeeper.selector);
        l.fulfill(0, result, 0, 0, 0);
    }
}
