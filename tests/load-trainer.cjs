'use strict';

const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Capture rendered fields and buttons while executing the PWA's actual
// scripts. Layout, focus and browser storage behavior need a real browser.
class Element {
  constructor(attributes = '') {
    this.attributes = new Map();
    for (const attr of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      this.attributes.set(attr[1], attr[2] ?? '');
    }
    this.id = this.getAttribute('id');
    this.className = this.getAttribute('class') || '';
    this.hidden = this.hasAttribute('hidden');
    this.style = {};
    this.classList = {toggle: () => {}};
    this.children = [];
    this.innerHTML = '';
  }
  setAttribute(key, value) {
    this.attributes.set(key, String(value));
    if (key === 'hidden') this.hidden = true;
  }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  hasAttribute(key) { return this.attributes.has(key); }
  removeAttribute(key) {
    this.attributes.delete(key);
    if (key === 'hidden') this.hidden = false;
  }
  set innerHTML(html) {
    this.html = String(html);
    this.children.length = 0;
    this.parsedButtons = null;
  }
  get innerHTML() { return this.html; }
  set textContent(value) { this.innerHTML = String(value); }
  get textContent() { return this.html.replace(/<[^>]+>/g, ''); }
  querySelectorAll(selector) {
    if (selector !== 'button' && selector !== '.cell') return [];
    if (!this.parsedButtons) {
      this.parsedButtons = Array.from(this.html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g), match => {
        const button = new Element(match[1]);
        button.innerHTML = match[2];
        return button;
      });
    }
    const buttons = this.parsedButtons.concat(this.children);
    return selector === 'button' ? buttons : buttons.filter(button => button.className.split(' ').includes('cell'));
  }
  querySelector(selector) {
    if (selector === 'tbody') return this.children[0] || this.appendChild(new Element());
    return this.querySelectorAll(selector)[0] || null;
  }
  appendChild(child) {
    if (child.parentNode) {
      const siblings = child.parentNode.children;
      const index = siblings.indexOf(child);
      if (index !== -1) siblings.splice(index, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  scrollIntoView() {}
}

function randomFromSeed(seed) {
  // Numerical Recipes' 32-bit LCG. Returning a new stream per VM keeps test
  // cases independent and lets a failure print its exact replay seed.
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function loadTrainer({seed = 20261128, storage = new Map(), confirm = () => true} = {}) {
  const root = path.join(__dirname, '..');
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  const markup = html.replace(scripts, '');
  const elements = new Map();
  for (const tag of markup.matchAll(/<[\w-]+\s+([^<>]*?\bid="([^"]+)"[^<>]*)>/g)) {
    elements.set(tag[2], new Element(tag[1]));
  }
  // These button groups are authored in HTML and wired during startup.
  for (const group of markup.matchAll(/<([a-z]+)\b[^>]*\bid="(segFormat|segMode|compareThemes)"[^>]*>([\s\S]*?)<\/\1>/gi)) {
    elements.get(group[2]).innerHTML = group[3];
  }
  const document = {
    getElementById: id => elements.get(id) || null,
    createElement: () => new Element(),
    querySelectorAll(selector) {
      const prefix = selector === '.tabs button' ? 'tab-' : selector === '.view' ? 'view-' : null;
      return prefix ? [...elements.values()].filter(el => el.id.startsWith(prefix)) : [];
    }
  };
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key)
  };
  const math = Object.create(Math);
  math.random = randomFromSeed(seed);
  const app = vm.createContext({document, localStorage, Math: math, navigator: {}, console, confirm});
  app.window = app;
  app.addEventListener = () => {};
  app.scrollTo = () => {};
  for (const [, attrs, body] of html.matchAll(scripts)) {
    const src = attrs.match(/\bsrc\s*=\s*(["'])(.*?)\1/i);
    const filename = src ? src[2] : 'index.html';
    const code = src ? readFileSync(path.join(root, filename), 'utf8') : body;
    vm.runInContext(code, app, {filename});
  }
  return app;
}

module.exports = {loadTrainer};
