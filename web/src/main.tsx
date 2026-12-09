import { StrictMode } from 'react';
import { BrowserRouter } from 'react-router-dom';
import * as ReactDOM from 'react-dom/client';
import App from './app/app';
import { attachStudyTimeTracker } from './services/studyTimeTracker';
import { auth } from './config/firebase';
import { store } from './store';
import { baseApi } from './store/api/baseApi';

// Study time left from an earlier visit is sent as soon as the learner is signed in (ADR 024).
attachStudyTimeTracker((userId) => {
  if (auth.currentUser?.uid === userId) {
    store.dispatch(baseApi.util.invalidateTags(['InteractionStats']));
  }
});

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
