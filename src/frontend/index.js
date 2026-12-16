const pages = {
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
};

const storyTitle = document.getElementById('story-title');
const storyText = document.getElementById('story-text');
const storyActions = document.getElementById('story-actions');

function showPage(id) {
  const page = pages[id];
  storyTitle.textContent = page.title;
  storyText.textContent = page.text;
  storyActions.replaceChildren(...page.choices.map(([label, next]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => showPage(next));
    return button;
  }));
  storyTitle.focus();
}

document.getElementById('start-story').addEventListener('click', () => showPage('pier'));

const loadButton = document.getElementById('load-package');
const packageStatus = document.getElementById('package-status');

document.getElementById('package-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (loadButton.disabled) return;

  const name = document.getElementById('package-name').value.trim();
  if (!/^[^/\\\u0000-\u001f]+\.rrs$/i.test(name)) {
    packageStatus.textContent = '请输入单个 .rrs 文件名，不要输入目录。';
    return;
  }

  loadButton.disabled = true;
  packageStatus.textContent = '正在加载…';
  try {
    const response = await fetch('./api/init_backend', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: name,
    });
    packageStatus.textContent = response.ok
      ? '游戏包已加载到引擎。这个工作台尚不直接播放外部游戏的剧情。'
      : '未能加载。请检查文件是否在游戏包目录，且由兼容的 Ren’Rs 编译器生成。';
  } catch {
    packageStatus.textContent = '无法连接引擎。请重新启动 Ren’Rs 后重试。';
  } finally {
    loadButton.disabled = false;
  }
});
