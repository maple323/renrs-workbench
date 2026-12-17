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
const pageIdLimit = 64;
const fileSizeLimit = 1024 * 1024;
// The longest JSON.stringify(trail) escapes each UTF-16 unit as \uXXXX,
// plus two quotes and a separator per ID, and the final closing bracket.
const bookmarkSizeLimit = historyLimit * (pageIdLimit * 6 + 3) + 1;
const demoKey = 'renrs:demo:v1';
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value, max) => typeof value === 'string' && value.length <= max && value.trim() !== '';
const hasPage = (story, id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(story.pages, id);

// Validate the whole graph before replacing the current story. Cycles are legal.
function validateStory(story) {
  if (!isRecord(story) || !isText(story.title, 120) || !isRecord(story.pages)) {
    throw new Error('需要剧本标题 title（1 至 120 字符）和页面对象 pages。');
  }
  const ids = Object.keys(story.pages);
  if (!ids.length || ids.length > 1000) throw new Error('剧本需包含 1 至 1000 页。');
  if (!hasPage(story, story.start)) throw new Error('start 必须指向剧本中的一页。');

  for (const id of ids) {
    if (!isText(id, pageIdLimit) || id.trim() !== id) throw new Error('页面 ID 限 1 至 64 字符，首尾不能有空白。');
    const page = story.pages[id];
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

async function readStoryFile(file, signal) {
  if (!/\.json$/i.test(file.name)) throw new Error('请选择 .json 剧本文件。');
  if (file.size > fileSizeLimit) throw new Error('剧本文件不能超过 1 MiB。');
  let bytes;
  let story;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    if (signal?.aborted) throw signal.reason;
    story = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('无法读取剧本，请检查文件是否为 UTF-8 编码的有效 JSON。');
  }
  validateStory(story);
  // A local bookmark namespace, not an integrity check. Works on WebViews
  // without SubtleCrypto. Never store the script or filename in localStorage.
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 16777619);
  // Retain the validated byte snapshot for export, not a possibly changed
  // file handle or a re-serialized object with a different bookmark.
  return { story, key: `renrs:story:v1:${bytes.length}:${hash >>> 0}`, bytes };
}

async function readFeaturedStory(embedded, signal) {
  let payload;
  try {
    if (embedded) {
      // The standalone edition must work offline. Keep the original bytes
      // (including whitespace) so both editions share the file's bookmark.
      payload = Uint8Array.from(atob(embedded.textContent), c => c.charCodeAt(0));
    } else {
      const response = await fetch('./featured-story.json', { signal, redirect: 'error' });
      if (!response.ok || Number(response.headers.get('content-length')) > fileSizeLimit) {
        throw new Error();
      }
      payload = await response.blob();
    }
  } catch {
    throw new Error('无法加载精选剧本。请重试，或从本机选择剧本。');
  }
  return readStoryFile(new File([payload], 'rain-archive.json'), signal);
}

function resume(story, key, host = globalThis) {
  try {
    const raw = host.localStorage.getItem(key);
    if (!raw || raw.length > bookmarkSizeLimit) return [story.start];
    const trail = JSON.parse(raw);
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
  const featured = document.getElementById('featured-story');
  const featuredButton = document.getElementById('open-featured-story');
  const featuredStatus = document.getElementById('featured-status');
  const embedded = document.getElementById('featured-story-data');
  const canFeature = featured && featuredButton && featuredStatus && (embedded || location.protocol !== 'file:');
  const exportButton = document.getElementById('export-current-story');
  const coverText = text.textContent;
  const coverSource = source.textContent;
  const stage = title.closest('.story');
  let cancelRead;
  let featuredStory;
  let exportBytes;

  function setExport(bytes) {
    exportBytes = bytes;
    if (exportButton) exportButton.hidden = !bytes;
  }

  function showCover(focus) {
    cancelRead?.();
    setExport(null);
    if (canFeature) featured.hidden = false;
    const trail = resume(demo, demoKey);
    stage.removeAttribute('data-local');
    fileStatus.textContent = '';
    if (featuredStatus) featuredStatus.textContent = '';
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
    cancelRead?.();
    const page = story.pages[trail[trail.length - 1]];
    const builtin = story === demo;
    const ending = !page.choices.length;
    const isFeatured = story === featuredStory?.story;
    if (canFeature) featured.hidden = isFeatured;
    const kind = builtin ? '内置短篇' : isFeatured ? '精选剧本' : '本地剧本';
    stage.toggleAttribute('data-local', !builtin);
    source.textContent = `${kind} · ${story.title}${ending ? ' · 结局' : ''}`;
    title.textContent = page.title;
    text.textContent = page.text;
    const restart = () => play(story, key, [story.start]);
    const choices = page.choices.map(([label, next]) => button(label, () => {
      if (builtin && next === story.start) restart();
      else {
        const history = trail.slice(1 - historyLimit);
        history.push(next);
        play(story, key, history);
      }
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

  // Only the latest reader action may move focus, replace a story or write
  // a bookmark. File.arrayBuffer cannot itself be cancelled.
  async function openStory(control, feedback, load) {
    if (control.disabled) return;
    cancelRead?.();
    const controller = new AbortController();
    const restoreFocus = document.activeElement === control;
    const timer = setTimeout(() => cancel('读取超时，请重试。'), 30000);
    function finish(message) {
      clearTimeout(timer);
      cancelRead = null;
      control.disabled = false;
      feedback.textContent = message;
    }
    function cancel(message = '') {
      controller.abort();
      finish(message);
      if (message && restoreFocus && document.activeElement === document.body) control.focus();
    }
    cancelRead = cancel;
    control.disabled = true;
    control.removeAttribute('aria-invalid');
    feedback.textContent = '正在读取…';
    try {
      const { story, key, bytes } = await load(controller.signal);
      if (controller.signal.aborted) return;
      const focus = document.activeElement === control || document.activeElement === document.body;
      fileInput.removeAttribute('aria-invalid');
      fileStatus.textContent = '';
      if (featuredStatus) featuredStatus.textContent = '';
      finish(`已打开「${story.title}」。`);
      play(story, key, resume(story, key), focus);
      setExport(bytes);
    } catch (error) {
      if (controller.signal.aborted) return;
      finish(error.message);
      if (control === fileInput) fileInput.setAttribute('aria-invalid', 'true');
      // Disabling a focused native input can move focus to the body.
      if (restoreFocus && document.activeElement === document.body) control.focus();
    }
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = ''; // Allow reopening the same file, including after editing it.
    openStory(fileInput, fileStatus, signal => readStoryFile(file, signal));
  });

  if (canFeature) {
    featuredButton.addEventListener('click', () => openStory(featuredButton, featuredStatus, async signal => {
      if (!featuredStory) featuredStory = await readFeaturedStory(embedded, signal);
      return featuredStory;
    }));
  }

  function downloadStory(content, filename) {
    const link = document.createElement('a');
    try {
      link.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
      link.download = filename;
      document.body.append(link);
      link.click();
    } catch {
      fileStatus.textContent = '无法下载剧本。请在支持文件下载的浏览器中重试。';
    } finally {
      link.remove();
      if (link.href) setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
  }
  document.getElementById('download-story').addEventListener('click', () => {
    downloadStory(JSON.stringify(demo, null, 2), 'lighthouse.json');
  });
  exportButton?.addEventListener('click', () => {
    if (exportBytes) downloadStory(exportBytes, 'story.json');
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
  if (document.getElementById('package-form')) setupInspector();
} else if (typeof module !== 'undefined') {
  module.exports = { demo, validateStory, readStoryFile, readFeaturedStory, resume, save, historyLimit, inspectPackage };
}
