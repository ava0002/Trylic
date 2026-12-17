const {app, BrowserWindow, ipcMain} = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
const events = [];
setTimeout(() => app.exit(2), 9000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, frame: false, width: 560, height: 220,
    webPreferences: {backgroundThrottling: false, preload: path.resolve('src/preload.js')},
  });
  win.setFocusable(false);
  win.setIgnoreMouseEvents(true, {forward: true});
  ipcMain.on('overlay:control-hover', (_, inside) => {
    events.push(inside);
    win.setIgnoreMouseEvents(!inside, {forward: true});
  });
  ipcMain.handle('music:control', (_, action) => { events.push(action); });
  ipcMain.handle('overlay:settings', () => { events.push('settings'); });
  const wc = win.webContents;
  await wc.loadFile(path.resolve('src/renderer/index.html'));
  wc.send('state:update', {clickThrough:true, playing:true, current:{line:'Example'}});
  await wc.executeJavaScript(`{
    const move = el => el.dispatchEvent(new MouseEvent('mousemove', {bubbles:true}));
    for (const b of document.querySelectorAll('header button')) {
      const rect = b.getBoundingClientRect();
      const target = document.elementFromPoint(rect.x+rect.width/2, rect.y+rect.height/2);
      if (!b.contains(target)) throw Error('Button obscured');
      move(target);
      target.dispatchEvent(new MouseEvent('click', {bubbles:true}));
      move(document.querySelector('#currentLine span'));
      move(document.querySelector('#status'));
    }
    move(document.querySelector('#settings svg'));
    document.dispatchEvent(new MouseEvent('mouseleave'));
    true;
  }`);
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(events, [true,'previous',false,true,'toggle',false,true,'next',false,true,'settings',false,true,false]);
  app.exit(0);
}).catch(err => { console.error(err); app.exit(1); });
