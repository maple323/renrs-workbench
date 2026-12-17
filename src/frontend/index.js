'use strict';

const demo = {
  title: '灯塔来信',
  start: 'pier',
  pages: {
    pier: {
      title: '潮水退去时',
      text: '你在码头捡到一封没有署名的信。信封上画着灯塔，海面却亮着一盏朝你移动的灯。',
      choices: [['沿堤岸去灯塔', 'tower'], ['留在码头等船靠岸', 'boat']],
    },
    tower: {
      title: '灯塔的守夜人',
      text: '守夜人把信翻到背面，笑了。发信人写的是明天的日期。你们把它放到窗台，决定等到天亮再拆。',
      choices: [['回到码头', 'pier']],
    },
    boat: {
      title: '最后一班船',
      text: '船长说，他正好要去灯塔换一盏坏掉的灯。你把信揣回口袋，带着它登上船。',
      choices: [['回到码头', 'pier']],
    },
  },
};

const historyLimit = 100;
const demoKey = 'renrs:demo:v1';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value, max) => typeof value === 'string' && value.length <= max && value.trim() !== '';
const hasPage = (story, id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(story.pages, id);

// Validate the whole graph before replacing the current story. Cycles are legal.
function validateStory(story) {
  if (!isRecord(story) || !isText(story.title, 120) || !isRecord(story.pages)) {
    throw new Error('需要剧本标题 title（1 至 120 字符）和页面对象 pages。');
  }
  const entries = Object.entries(story.pages);
  if (!entries.length || entries.length > 1000) throw new Error('剧本需包含 1 至 1000 页。');
  if (!hasPage(story, story.start)) throw new Error('start 必须指向剧本中的一页。');

  for (const [id, page] of entries) {
    if (!isText(id, 64) || id.trim() !== id) throw new Error('页面 ID 限 1 至 64 字符，首尾不能有空白。');
    if (!isRecord(page) || !isText(page.title, 120) || !isText(page.text, 12000)) {
      throw new Error(`页面「${id}」需要非空标题和正文，分别不超过 120 和 12000 字符。`);
    }
    if (!Array.isArray(page.choices) || page.choices.length > 12) {
      throw new Error(`页面「${id}」的 choices 应为最多 12 项的数组，结尾可用 []。`);
    }
    for (const choice of page.choices) {
      if (!Array.isArray(choice) || choice.length !== 2 || !isText(choice[0], 160) || !hasPage(story, choice[1])) {
        throw new Error(`页面「${id}」的选项应为 [1 至 160 字符的文字, 已有页面 ID]。`);
      }
    }
  }
  return story;
}

async function readStoryFile(file) {
  if (!/\.json$/i.test(file.name)) throw new Error('请选择 .json 剧本文件。');
  if (file.size > 1024 * 1024) throw new Error('剧本文件不能超过 1 MiB。');
  let bytes;
  let story;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    story = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('无法读取剧本，请检查文件是否为 UTF-8 编码的有效 JSON。');
  }
  validateStory(story);
  // A local bookmark namespace, not an integrity check. Works on WebViews
  // without SubtleCrypto. Never store the script or filename in localStorage.
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return { story, key: `renrs:story:v1:${bytes.length}:${hash >>> 0}` };
}

function resume(story, key, host = globalThis) {
  try {
    const trail = JSON.parse(host.localStorage.getItem(key));
    if (Array.isArray(trail) && trail.length > 0 && trail.length <= historyLimit &&
        trail.every((id, index) => hasPage(story, id) &&
          (!index || story.pages[trail[index - 1]].choices.some(([, next]) => next === id)))) {
      return trail;
    }
  } catch {
    // A corrupt save or a WebView without storage must not block reading.
  }
  return [story.start];
}

function save(key, trail, host = globalThis) {
  try {
    host.localStorage.setItem(key, JSON.stringify(trail));
    return true;
  } catch {
    return false;
  }
}

function button(label, onClick) {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  control.addEventListener('click', onClick);
  return control;
}

function setupReader() {
  const source = document.getElementById('story-source');
  const title = document.getElementById('story-title');
  const text = document.getElementById('story-text');
  const actions = document.getElementById('story-actions');
  const controls = document.getElementById('story-controls');
  const status = document.getElementById('story-status');
  const start = document.getElementById('start-story');
  const fileInput = document.getElementById('story-file');
  const fileStatus = document.getElementById('story-file-status');
  const coverText = text.textContent;
  const coverSource = source.textContent;
  const stage = title.closest('.story');

  function showCover(focus) {
    const trail = resume(demo, demoKey);
    stage.removeAttribute('data-local');
    fileStatus.textContent = '';
    fileInput.removeAttribute('aria-invalid');
    source.textContent = coverSource;
    title.textContent = demo.title;
    text.textContent = coverText;
    actions.replaceChildren(start);
    controls.replaceChildren();
    controls.hidden = true;
    status.textContent = '';
    if (trail.length > 1) {
      actions.prepend(button('继续阅读', () => play(demo, demoKey, trail)));
      status.textContent = `上次读到「${demo.pages[trail[trail.length - 1]].title}」`;
    }
    if (focus) title.focus();
  }

  function play(story, key, trail, focus = true) {
    const page = story.pages[trail[trail.length - 1]];
    const builtin = story === demo;
    const ending = !page.choices.length;
    stage.toggleAttribute('data-local', !builtin);
    source.textContent = `${builtin ? '内置短篇' : '本地剧本'} · ${story.title}${ending ? ' · 结局' : ''}`;
    title.textContent = page.title;
    text.textContent = page.text;
    const restart = () => play(story, key, [story.start]);
    const choices = page.choices.map(([label, next]) => button(label, () => {
      if (builtin && next === story.start) restart();
      else play(story, key, [...trail, next].slice(-historyLimit));
    }));
    actions.replaceChildren(...(ending ? [button('重新开始', restart)] : choices));
    const navigation = [];
    if (!builtin && trail.length > 1) {
      navigation.push(button('上一页', () => play(story, key, trail.slice(0, -1))));
    }
    if (!builtin && !ending && (trail.length > 1 || trail[0] !== story.start)) {
      navigation.push(button('重新开始', restart));
    }
    navigation.push(button('返回首页', () => showCover(true)));
    controls.replaceChildren(...navigation);
    controls.hidden = false;
    status.textContent = save(key, trail)
      ? '进度已保存在本机。'
      : '无法保存进度。可继续阅读，但切换或关闭后会丢失本次进度。';
    if (focus) title.focus();
  }

  start.addEventListener('click', () => play(demo, demoKey, [demo.start]));
  showCover(false);

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file || fileInput.disabled) return;
    const restoreFocus = document.activeElement === fileInput;
    fileInput.value = ''; // Allow reopening the same file, including after editing it.
    fileInput.disabled = true;
    fileInput.removeAttribute('aria-invalid');
    fileStatus.textContent = '正在读取…';
    try {
      const { story, key } = await readStoryFile(file);
      const focus = document.activeElement === fileInput || document.activeElement === document.body;
      play(story, key, resume(story, key), focus);
      fileStatus.textContent = `已打开「${story.title}」。`;
    } catch (error) {
      fileStatus.textContent = error.message;
      fileInput.setAttribute('aria-invalid', 'true');
    } finally {
      fileInput.disabled = false;
      // Disabling a focused native input can move focus to the body.
      if (restoreFocus && document.activeElement === document.body) fileInput.focus();
    }
  });

  document.getElementById('download-story').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(demo, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'lighthouse.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
}

async function inspectPackage(name, signal) {
  const response = await fetch('./api/init_backend', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: name,
    signal,
  });
  const result = await response.json();
  if (!response.ok) return typeof result?.error === 'string' ? result.error : '无法检查此游戏包。';
  if (result?.name !== name || result.format !== 'legacy-rrs' ||
      !Number.isSafeInteger(result.entryCount) || result.entryCount < 0) {
    return '引擎返回的检查结果无效。请确认引擎版本。';
  }
  return `「${name}」检查通过，包含 ${result.entryCount} 项资源。`;
}

function setupInspector() {
  const form = document.getElementById('package-form');
  const input = document.getElementById('package-name');
  const submit = document.getElementById('load-package');
  const status = document.getElementById('package-status');
  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid');
    status.textContent = '';
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const name = input.value.trim();
    if (!/^[^/\\:\u0000-\u001f\u007f-\u009f]+\.rrs$/i.test(name) || new TextEncoder().encode(name).length > 255) {
      status.textContent = '请输入单个 .rrs 文件名（最多 255 字节），不要输入目录。';
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }

    if (location.protocol === 'file:') {
      status.textContent = '直接打开网页时只能试玩剧本。检查游戏包请启动 Ren’Rs 引擎。';
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const restoreFocus = document.activeElement === submit;
    submit.disabled = input.readOnly = true;
    status.textContent = '正在检查…';
    try {
      status.textContent = await inspectPackage(name, controller.signal);
    } catch {
      status.textContent = controller.signal.aborted
        ? '检查超时，请稍后重试。'
        : '无法连接引擎。请启动 Ren’Rs 后重试。';
    } finally {
      clearTimeout(timer);
      submit.disabled = input.readOnly = false;
      if (restoreFocus && document.activeElement === document.body) submit.focus();
    }
  });
}

if (typeof document !== 'undefined') {
  setupReader();
  setupInspector();
} else if (typeof module !== 'undefined') {
  module.exports = { demo, validateStory, readStoryFile, resume, save, historyLimit, inspectPackage };
}
