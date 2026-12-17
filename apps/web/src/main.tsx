import { createRoot } from 'react-dom/client';
import { Stage } from '@rain/stage-ui';
import type { Story } from '@rain/scenario';
import '@rain/stage-ui/stage.css';
import story from '../../../stories/rain-archive-v2/story.json';

// Build runs the schema and graph validator. Static JSON is the same input in both builds.
const root = createRoot(document.getElementById('root')!);
root.render(<Stage story={story as Story} />);
