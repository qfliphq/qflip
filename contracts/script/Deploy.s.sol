// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "forge-std/Script.sol";
import "../src/QflipLedger.sol";

contract Deploy is Script {
    function run() external {
        address keeper = vm.envAddress("KEEPER");
        vm.startBroadcast(vm.envUint("DEPLOYER_KEY"));
        QflipLedger l = new QflipLedger(keeper);
        vm.stopBroadcast();
        console.log("QflipLedger", address(l));
    }
}
