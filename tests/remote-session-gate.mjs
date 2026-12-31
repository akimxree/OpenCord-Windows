import assert from 'node:assert/strict';
import { RemoteSessionGate } from '../src/components/call/remoteSessionGate.ts';
const owner=new RemoteSessionGate(),controller=new RemoteSessionGate();
const one=controller.begin('call');assert(one);assert(owner.accept('call',one));assert(owner.matches('call',one));assert(controller.matches('call',one,true));owner.clear('call');controller.clear('call');
assert(!owner.accept('call',one));assert(!owner.matches('call',one));const two=controller.begin('call');assert(two&&two!==one);assert(owner.accept('call',two));assert(!owner.matches('call',one));assert(!controller.matches('call',one,true));assert(!owner.matches('other',two));assert(owner.matches('call',two));
owner.clear('call');controller.clear('call');assert(!owner.accept('call',undefined));
const legacyOwner=new RemoteSessionGate(),legacyController=new RemoteSessionGate();assert(legacyOwner.accept('legacy',undefined));assert(legacyOwner.matches('legacy',undefined));legacyOwner.clear('legacy');assert(!legacyOwner.accept('legacy',undefined));assert(legacyOwner.accept('fresh',undefined));
assert(legacyController.begin('legacy-call'));assert(legacyController.matches('legacy-call',undefined,true));legacyController.clear('legacy-call');assert.equal(legacyController.begin('legacy-call'),null);assert(legacyController.begin('new-call'));
console.log('PASS signed permission-session isolation, retired nonce rejection, cross-call mismatch and single-grant legacy fallback');
