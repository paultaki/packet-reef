import test from 'node:test';
import assert from 'node:assert/strict';
import {appRoster,matchesApp} from '../public/app-filter.js';
const flows=[{id:'1',proc:'Safari',cls:'https',inBps:20,outBps:10},{id:'2',proc:'Safari Helper',cls:'https',inBps:50,outBps:0},{id:'3',proc:'Safari',cls:'quic',inBps:5,outBps:0}];
test('an app filter never leaks another app sharing its species or name prefix',()=>{
 assert.deepEqual(flows.filter(f=>matchesApp(f,'Safari')).map(f=>f.id),['1','3']);
 assert.equal(flows.filter(f=>matchesApp(f,null)).length,3);
});
test('missing selected app remains clearable, with zero displayed flows',()=>{
 const roster=appRoster([], 'Safari');assert.deepEqual(roster,[{name:'Safari',count:0,bps:0}]);
});
test('app names are map keys, including prototype-like and markup strings',()=>{
 const roster=appRoster([...flows,{proc:'__proto__',inBps:1},{proc:'<img src=x>',outBps:2}]);
 assert.equal(roster.find(a=>a.name==='Safari').bps,35);assert.equal(roster.length,4);
});
test('unnamed flows form a selectable explicit group without crashing the roster',()=>{
 const unnamed=[{proc:null},{},{proc:''}];
 assert.deepEqual(appRoster(unnamed),[{name:'Unknown app',count:3,bps:0}]);
 assert.equal(unnamed.filter(f=>matchesApp(f,'Unknown app')).length,3);
 assert.equal(matchesApp(flows[0],'Unknown app'),false);
});
