import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {_electron as electron} from 'playwright';
import {observeRaw} from '../tests/support/raw-runtime.mjs';
import {assertRealVideoAdvancement} from '../tests/support/video-frame.mjs';
import {revealSidebarControl,fitCanvas} from './smoke-steps.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'output/playwright','mvp-'+Date.now());
await fs.mkdir(out,{recursive:true});
const report={status:'running',scope:'MVP actual native core flows, not formal Gate C',out,checks:[],raw:[],pageErrors:[],consoleErrors:[],screenshots:[]};
const env={...process.env,CANVAS_DEV_URL:'http://127.0.0.1:5198/',CANVAS_USER_DATA:path.join(out,'profile')};
delete env.CANVAS_HEADLESS;
delete env.ELECTRON_RUN_AS_NODE;
const {preview}=await import('vite');
const server=await preview({root,configFile:false,build:{outDir:path.join(root,'dist')},preview:{host:'127.0.0.1',port:5198,strictPort:true}});
let app,page,observer;
async function launch(){
 app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[path.join(root,'dist-native/main.cjs')],env});
 app.process().stdout?.on('data',bytes=>{void fs.appendFile(path.join(out,'native.stdout.log'),bytes);});
 app.process().stderr?.on('data',bytes=>{void fs.appendFile(path.join(out,'native.stderr.log'),bytes);});
 page=await app.firstWindow();page.setDefaultTimeout(15000);
 page.on('pageerror',e=>report.pageErrors.push(e.message));page.on('console',m=>{if(m.type()==='error')report.consoleErrors.push(m.text());});
 await page.waitForURL('http://127.0.0.1:5198/',{waitUntil:'domcontentloaded',timeout:30000});
 observer=await observeRaw(page,{tool:'mvp-smoke',coverage:'Real UI after native first navigation; initial cold navigation not claimed'});
}
async function close(){
 if(!app)return;await observer?.flush();report.raw.push(...(observer?.rows??[]));
 const closing=app.waitForEvent('close',{timeout:20000});await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.close()));await closing;
 report.checks.push({name:'normal-native-close',passed:true});app=null;
}
async function screenshot(name){
 const file=path.join(out,name+'.png');
 try {
  let timer;
  const encoded=await Promise.race([app.evaluate(async({BrowserWindow})=>{const main=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()==='http://127.0.0.1:5198/');if(!main)throw new Error('No MVP window');return (await main.webContents.capturePage()).toPNG().toString('base64');}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Native capture timed out; core flow continues')),5000);})]).finally(()=>clearTimeout(timer));
  await fs.writeFile(file,Buffer.from(encoded,'base64'));report.screenshots.push(file);
 }catch(error){(report.captureWarnings??=[]).push({name,error:String(error)});}
}
async function readWorkspace() {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('field-creator-workspace', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('workspace', 'readonly').objectStore('workspace').get('main');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  });
}
async function saved(check) {
  await page.getByTestId('save-status').filter({hasText:'已保存到本机'}).waitFor({state:'attached'});
  const workspace = await readWorkspace();
  const board = workspace.boards.find(item => item.id === workspace.activeBoardId);
  check?.(board, workspace);
  return workspace;
}
function library(title) {
  return page.locator('.library-item').filter({has:page.getByText(title,{exact:true})});
}
async function checkPlayback(board, evidence) {
  const id = board.nodes.find(node => node.data.kind === 'video').id;
  await library('MVP测试短片').dblclick();
  const scopeSelector = `.react-flow__node[data-id="${id}"]`;
  await page.locator(scopeSelector).locator('video').waitFor({state:'visible'});
  await page.locator(scopeSelector).hover();
  const pauseLabel = '暂停：MVP测试短片';
  await assertRealVideoAdvancement(page, {scopeSelector, evidence, playLabel:'播放：MVP测试短片', pauseLabel});
  await page.locator(scopeSelector).getByRole('button', {name:pauseLabel, exact:true}).click();
}
try{
 await launch();await page.getByRole('heading').first().waitFor();
 await fs.writeFile(path.join(out,'startup.txt'),await page.locator('body').ariaSnapshot());
 if(process.argv.includes('--inspect')){console.log(await page.locator('body').ariaSnapshot());await screenshot('welcome');report.status='inspected';}
 else {
  const title = 'MVP 核心流程实测';
  const newProject = page.getByRole('button', {name:'新建项目', exact:true});
  await revealSidebarControl(page, newProject);
  await newProject.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('新项目名称', {exact:true}).fill(title);
  await dialog.getByRole('button', {name:'创建项目', exact:true}).click();
  await page.getByRole('button', {name:title, exact:true}).waitFor();
  await saved(board => assert.equal(board.title, title));
  report.checks.push({name:'create-project-through-UI',passed:true});

  const sections = page.getByRole('list', {name:`${title} 列表`});
  const script = '第一幕：打开窗，看一眼清晨。';
  await sections.getByText('分镜头', {exact:true}).click();
  await page.getByRole('textbox', {name:'创作脚本'}).fill(script);
  await saved(board => assert.equal(board.storyboardScript, script));
  await sections.getByText('画布', {exact:true}).click();
  report.checks.push({name:'save-storyboard-script',passed:true});

  const video = path.join(out, 'MVP测试短片.mp4');
  await fs.copyFile(path.join(root, 'public/assets/samples/breakfast-stall.mp4'), video);
  await page.getByLabel('视频文件', {exact:true}).setInputFiles(video);
  await library('MVP测试短片').waitFor();
  const imported = await saved(board => assert.equal(board.nodes.length, 1));
  const original = imported.boards.find(item => item.id === imported.activeBoardId);
  await fitCanvas(page);
  await checkPlayback(original, report.playback = {});
  report.checks.push({name:'import-local-video-and-decode-playback',passed:true});

  await library('MVP测试短片').click();
  // Move focus off the sidebar button so Delete reaches the canvas.
  await page.getByTestId('canvas').focus();
  await page.keyboard.press('Delete');
  const removed = await saved((board, ws) => {
    assert.equal(board.nodes.length, 0);
    assert.equal(ws.videoDrafts?.length, 1);
  });
  await page.getByRole('button', {name:'撤销', exact:true}).click();
  await saved((board, ws) => {
    assert.equal(board.nodes[0]?.id, original.nodes[0].id);
    assert.equal(ws.videoDrafts?.length ?? 0, 0);
  });
  await page.getByRole('button', {name:'重做', exact:true}).click();
  await saved((board, ws) => {
    assert.equal(board.nodes.length, 0);
    assert.deepEqual(ws.videoDrafts, removed.videoDrafts);
  });
  await page.getByTestId('canvas').getByRole('button', {name:'已移除视频，1个视频', exact:true}).click();
  await dialog.getByRole('button', {name:'恢复视频'}).click();
  await saved((board, ws) => {
    assert.equal(board.nodes[0]?.id, original.nodes[0].id);
    assert.equal(ws.videoDrafts?.length ?? 0, 0);
  });
  report.checks.push({name:'video-draft-delete-undo-redo-and-restore',passed:true});

  await page.getByRole('button', {name:`项目操作：${title}`}).click();
  await page.getByRole('menuitem', {name:'复制项目'}).click();
  await page.getByRole('button', {name:`${title} 副本`, exact:true}).waitFor();
  const before = await saved(board => {
    assert.equal(board.title, `${title} 副本`);
    assert.equal(board.storyboardScript, script);
    assert.equal(board.nodes[0]?.data.nativeAssetId, original.nodes[0].data.nativeAssetId);
    assert.notEqual(board.nodes[0]?.id, original.nodes[0].id);
  });
  await fitCanvas(page);
  await checkPlayback(before.boards.find(item => item.id === before.activeBoardId), report.copiedPlayback = {});
  report.checks.push({name:'duplicate-project-with-playable-local-video',passed:true});

  await close();await launch();await page.getByTestId('canvas').waitFor();
  const after = await saved();
  assert.equal(after.activeBoardId, before.activeBoardId);
  const data = ws => ws.boards.map(({viewport,...board}) => board);
  assert.deepEqual(data(after), data(before));
  await fitCanvas(page);
  await checkPlayback(after.boards.find(item => item.id === after.activeBoardId), report.reopenedPlayback = {});
  report.checks.push({name:'exact-content-reopen-with-playable-media',passed:true});
  report.status='passed';
 }
 await close();
}catch(error){report.status='failed';report.failure=error.stack;try{if(page&&!page.isClosed()){await fs.writeFile(path.join(out,'failure-ui.txt'),await page.locator('body').ariaSnapshot());await screenshot('failure');}}catch(captureError){report.captureFailure=String(captureError);}try{await close();}catch(closeError){report.closeFailure=String(closeError);app?.process().kill();}}
await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({status:report.status,out,checks:report.checks,rawCount:report.raw.length,failure:report.failure??null}));
server.httpServer.closeAllConnections();await new Promise(resolve=>server.httpServer.close(resolve));
if(report.status==='failed')process.exitCode=1;
