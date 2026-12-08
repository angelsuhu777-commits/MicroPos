import test from "node:test";
import assert from "node:assert/strict";
import {hasCustomerFinancePermission} from "../src/ledger-permissions.js";
test("owner always allowed",()=>assert.equal(hasCustomerFinancePermission({role:"owner",permissions:[]}),true));
test("existing customers grant permits access",()=>{assert.equal(hasCustomerFinancePermission({role:"manager",permissions:["customers"]}),true);assert.equal(hasCustomerFinancePermission({role:"cashier",permissions:["billing","customers"]}),true);});
test("finance grant permits access",()=>assert.equal(hasCustomerFinancePermission({role:"admin",permissions:["finance"]}),true));
test("role alone, wildcard and unrelated grants are denied",()=>{assert.equal(hasCustomerFinancePermission({role:"admin",permissions:["*"]}),false);assert.equal(hasCustomerFinancePermission({role:"cashier",permissions:["billing"]}),false);assert.equal(hasCustomerFinancePermission({role:"inventory",permissions:["inventory"]}),false);});
