/* Exercise offline controls without browser/network access / Kiểm điều khiển offline, không truy cập browser hay mạng. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element(tagName='DIV', dataset={}) {
  const events = {};
  const attrs = {};
  const classes = new Set();
  return {tagName,dataset,hidden:false,value:'',textContent:'',events,attrs,
    classList:{toggle(name,on){on?classes.add(name):classes.delete(name);}},
    setAttribute(name,value){attrs[name]=value;}, removeAttribute(name){delete attrs[name];},
    addEventListener(name,handler){events[name]=handler;}, focus(){this.focused=true;}};
}

function setup(denyStorage=false) {
  const cards = [element('A',{category:'modules',search:'Đọc trang và OCR'}),
    element('A',{category:'workflow',search:'Luồng hỏi đáp'}),
    element('A',{category:'tests',search:'Bộ kiểm thử'})];
  const controls = ['all','modules','workflow','tests'].flatMap(filter =>
    [element('BUTTON',{filter}),element('A',{filter})]);
  const ids = Object.fromEntries(['search','result-count','empty','theme','reset'].map(key=>[key,element(key==='search'?'INPUT':'BUTTON')]));
  const document = {documentElement:{dataset:{}},activeElement:{tagName:'BODY'},events:{},
    querySelectorAll(selector){return selector==='.diagram-card'?cards:controls;},
    getElementById(id){return ids[id];},addEventListener(name,handler){this.events[name]=handler;}};
  const system = {matches:false,addEventListener(name,handler){this.change=handler;}};
  const saved = {};
  const localStorage = {getItem(key){if(denyStorage)throw Error('disabled');return saved[key]??null;},
    setItem(key,value){if(denyStorage)throw Error('disabled');saved[key]=value;}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../tools/architecture/home.js'),'utf8'),
    {document,localStorage,matchMedia:()=>system});
  return {cards,controls,ids,document,system,saved};
}

// Search, group intersection, empty state and recovery / Tìm kiếm, kết hợp nhóm, trạng thái rỗng và phục hồi.
const state = setup();
assert.equal(state.ids['result-count'].textContent,'3 / 3 sơ đồ');
state.ids.search.value='DOC OCR';state.ids.search.events.input();
assert.deepEqual(state.cards.map(card=>card.hidden),[false,true,true]);
const workflow = state.controls.find(c=>c.tagName==='BUTTON'&&c.dataset.filter==='workflow');
workflow.events.click();assert.equal(state.ids.empty.hidden,false);
assert.equal(workflow.attrs['aria-pressed'],'true');
state.ids.reset.events.click();assert.equal(state.ids.search.value,'');
assert.equal(state.cards.every(card=>!card.hidden),true);assert.equal(state.ids.search.focused,true);
state.ids.search.focused=false;
state.document.events.keydown({key:'/',preventDefault(){}});
assert.equal(state.ids.search.focused,true);
state.ids.search.focused=false;state.document.activeElement.tagName='INPUT';
state.document.events.keydown({key:'/',preventDefault(){throw Error('typing must not be intercepted');}});
assert.equal(state.ids.search.focused,false);

// Theme remains usable when file: storage is denied / Đổi giao diện vẫn chạy khi file: không cho lưu trữ.
for(const denied of [false,true]) {
  const s=setup(denied);s.system.change({matches:true});
  assert.equal(s.document.documentElement.dataset.theme,'dark');
  s.ids.theme.events.click();assert.equal(s.document.documentElement.dataset.theme,'light');
  s.system.change({matches:true});assert.equal(s.document.documentElement.dataset.theme,'light');
  assert.equal(s.ids.theme.attrs['aria-label'],'Bật giao diện tối');
}
console.log('PASS: search, filters, empty/reset, keyboard, theme and denied storage');
