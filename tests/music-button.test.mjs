import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import React from 'react';
import TestRenderer,{act} from 'react-test-renderer';
import ts from 'typescript';

const require=createRequire(import.meta.url),read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');

/** The button with a stand-in for the browser's audio player. */
async function player(t,{language='en'}={}){
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const calls=[],notices=[],song={paused:true,error:null,
  play(){calls.push('play');this.paused=false;audio().onPlay();return Promise.resolve();},
  pause(){calls.push('pause');this.paused=true;audio().onPause();},
  load(){calls.push('load');this.paused=true;this.error=null;}};
 const site={t:(en,vi)=>language==='vi'?vi:en,notice:(...message)=>notices.push(message)};
 const load=file=>{const loaded={exports:{}},code=ts.transpileModule(read('components/'+file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 vm.runInThisContext('(function(exports,require,module){'+code+'\n})')(loaded.exports,id=>id==='./site-context'?{useSite:()=>site}:require(id),loaded);return loaded.exports;};
 let renderer;
 await act(async()=>{renderer=TestRenderer.create(React.createElement(load('music-button.tsx').MusicButton),{createNodeMock:node=>node.type==='audio'?song:null});});
 t.after(async()=>{await act(async()=>renderer.unmount());delete globalThis.IS_REACT_ACT_ENVIRONMENT;});
 const audio=()=>renderer.root.findByType('audio').props,button=()=>renderer.root.findByType('button').props;
 return {calls,notices,audio,button,shape:()=>renderer.root.findByType('path').props.d,press:()=>act(async()=>button().onClick()),
  event:name=>act(async()=>audio()[name]()),fail:()=>act(async()=>{song.error={code:4};audio().onError();})};
}

test('the song waits for a press, then the button pauses and resumes it',async t=>{
 const h=await player(t),play=h.shape();
 assert.equal(h.audio().preload,'none');assert.equal(h.audio().autoPlay,undefined);assert.deepEqual(h.calls,[]);assert.equal(h.button()['aria-label'],'Play music');
 await h.press();assert.equal(h.button()['aria-label'],'Pause music');assert.equal(h.button()['data-loading'],true);assert.notEqual(h.shape(),play);
 await h.event('onPlaying');assert.equal(h.button()['data-loading'],undefined);
 await h.event('onWaiting');assert.equal(h.button()['data-loading'],true);
 await h.press();assert.equal(h.button()['aria-label'],'Play music');assert.equal(h.button()['data-loading'],undefined);assert.equal(h.shape(),play);
 await h.press();assert.deepEqual(h.calls,['play','pause','play']);
});

test('the end of the song brings back the play button',async t=>{
 const h=await player(t);await h.press();await h.event('onPlaying');
 // The browser pauses a song that has ended.
 await h.event('onPause');assert.equal(h.button()['aria-label'],'Play music');
});

test('a failed download says so in the visitor’s language, and the next press tries again',async t=>{
 const h=await player(t,{language:'vi'});assert.equal(h.button().title,'Phát nhạc');
 await h.press();await h.fail();
 assert.equal(h.button()['aria-label'],'Phát nhạc');assert.deepEqual(h.notices,[['Không thể tải nhạc. Vui lòng thử lại.','error']]);
 await h.press();assert.deepEqual(h.calls,['play','load','play']);assert.equal(h.button()['aria-label'],'Tạm dừng nhạc');
});

test('every public page has the button while the season is on, and only R2 has the song',()=>{
 const shell=read('components/site-shell.tsx');
 assert.equal(shell.split('<MusicButton/>').length,2,'one button, so one song');
 assert.match(shell,/export function Header\(\)\{[\s\S]*if\(path\.startsWith\("\/admin"\)\)return null;[\s\S]*\{content\.settings\.contact_phone\}<\/span><\/a>\{HOME_FESTIVE_LIGHTS_ENABLED&&<HeaderMusic\/>\}<\/div>[\s\S]*export function Footer/,'right after the hotline number');
 assert.match(shell,/const MusicButton = dynamic\(.*\{ ssr: false, loading: \(\) => <span className="music-button" style=\{\{ visibility: "hidden" \}\}\/> \}\);/,'the space is there before the button loads');
 // The server does not know who switched Xmas off. A script that runs before the band is drawn does.
 assert.match(shell,/<header className="site-header rental-site-header" ref=\{header\}>\s*\{\/\*[^*]*\*\/\}\s*\{HOME_FESTIVE_LIGHTS_ENABLED && <script dangerouslySetInnerHTML=\{\{ __html: FESTIVE_PREPAINT \}\}\/>\}/);
 const tight=read('app/music-button.css').match(/[^{}]*:has\(\.music-button\)[^{}]*(?=\{)/g);
 assert.equal(tight.length,11);assert.ok(tight.every(rule=>rule.trim().startsWith(':root:not([data-home-xmas-off]) ')),'the band closes up only while Xmas is on');
 assert.match(read('components/music-button.tsx'),/"https:\/\/home-media\.garyagency\.com\/music\/[\w-]+\.mp3"/);
 assert.equal(fs.existsSync(new URL('../public/music',import.meta.url)),false,'Netlify would serve a copy of the song');
});
