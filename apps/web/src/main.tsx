import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Stage } from '@rain/stage-ui';
import { validateStory, type Story } from '@rain/scenario';
import { samples } from 'virtual:story-catalog';
import '@rain/stage-ui/stage.css';
import './workbench.css';

const MAX_BYTES = 2 * 1024 * 1024;
const byId = new Map(samples.map((story) => [story.id, story]));
const embedded = document.getElementById('workbench-story');
const getUrlStory = () => byId.get(new URLSearchParams(location.search).get('story') ?? '') ?? samples[0];
type LoadStatus = { story: Story; revision: number; local: boolean };

function readStory(text: string) {
  const result = validateStory(JSON.parse(text.replace(/^\uFEFF/, '')));
  if (!result.ok) throw new Error(result.issues.slice(0, 3).join('；'));
  return result.story;
}

function Workbench() {
  const [loaded, setLoaded] = useState<LoadStatus | undefined>(() => {
    const story = embedded ? readStory(embedded.textContent ?? '') : getUrlStory();
    return story ? { story, revision: 0, local: false } : undefined;
  });
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const operation = useRef(0);
  useEffect(() => {
    if (embedded) return;
    const sync = () => {
      ++operation.current;
      const story = getUrlStory();
      if (story) setLoaded((old) => old?.story === story ? old : { story, revision: (old?.revision ?? 0) + 1, local: false });
      setError('');
    };
    addEventListener('popstate', sync);
    return () => removeEventListener('popstate', sync);
  }, []);

  function select(value: string) {
    ++operation.current;
    const story = byId.get(value);
    if (!story) return;
    const url = new URL(location.href);
    url.searchParams.set('story', value);
    if (url.href !== location.href) history.pushState(null, '', url);
    setError('');
    setLoaded((old) => ({ story, revision: (old?.revision ?? 0) + 1, local: false }));
  }

  async function importStory(input: HTMLInputElement) {
    const source = input.files?.[0];
    input.value = '';
    if (!source) return;
    const id = ++operation.current;
    try {
      if (source.size > MAX_BYTES) throw new Error('剧本文件不能超过 2 MiB。');
      const story = readStory(await source.text());
      if (id !== operation.current) return;
      if (!embedded) {
        const url = new URL(location.href);
        url.searchParams.delete('story');
        if (url.href !== location.href) history.replaceState(null, '', url);
      }
      setLoaded((old) => ({ story, revision: (old?.revision ?? 0) + 1, local: true }));
      setError('');
    } catch (cause) {
      if (id !== operation.current) return;
      const details = cause instanceof SyntaxError ? '文件不是有效的 JSON。' : cause instanceof Error ? cause.message : '未知错误。';
      setError(`未载入剧本：${details}`);
    }
  }

  if (!loaded) return <p role="alert">没有可打开的剧本。</p>;
  const { story, revision, local } = loaded;
  return <div className="wb-shell">
    <header className="wb-bar" aria-label="工作台">
      <a className="wb-wordmark" href={embedded ? '#root' : './'}>Ren’Rs <span>Workbench</span></a>
      <div className="wb-tools">
        {samples.length > 0 && <select aria-label="切换剧本" value={local ? 'local' : story.id} onChange={(event) => select(event.target.value)}>
          {local && <option value="local">本地剧本：{story.title}</option>}
          {samples.map((story) => <option key={story.id} value={story.id}>{story.title}</option>)}
        </select>}
        {samples.length === 0 && <span className="wb-edition">离线单篇</span>}
        <button type="button" onClick={() => file.current?.click()}>导入 JSON</button>
        <input ref={file} aria-label="选择剧本 JSON" type="file" accept=".json,application/json" hidden onChange={(event) => void importStory(event.currentTarget)} />
        {!embedded && !local && <a className="wb-download" href={`./offline/${story.id}.html`} download>离线版</a>}
      </div>
    </header>
    {error && <p className="wb-error" role="alert">{error}</p>}
    <Stage key={revision} story={story} />
    {(story.meta?.author || story.meta?.license) && <footer className="wb-credit">
      {story.meta.source && !embedded
        ? <a href={story.meta.source} rel="noreferrer">{story.meta.author ?? '原作'}</a>
        : <span>{story.meta.author}</span>}
      {story.meta.license && <span>{story.meta.license}</span>}
    </footer>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<Workbench />);
