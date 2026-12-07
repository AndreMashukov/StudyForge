import { StrictMode } from 'react';
import { BrowserRouter } from 'react-router-dom';
import * as ReactDOM from 'react-dom/client';
import App from './app/app';
import { attachStudyTimeTracker } from './services/studyTimeTracker';

// Study time left from an earlier visit is sent as soon as the learner is signed in (ADR 024).
attachStudyTimeTracker();

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);

root.render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
);
