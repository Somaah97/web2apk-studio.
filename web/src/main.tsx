import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/ibm-plex-sans-arabic/latin-600.css';
import '@fontsource/ibm-plex-sans-arabic/latin-700.css';
import './index.css';
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { api, ApiError } from './api';
import { BuildDetails, Builds } from './pages/Builds';
import { Dashboard } from './pages/Dashboard';
import { Help } from './pages/Help';
import { LiveSettings } from './pages/LiveSettings';
import { Login } from './pages/Login';
import { ProjectDetails } from './pages/ProjectDetails';
import { EditProject, ProjectForm } from './pages/ProjectForm';
import { Projects } from './pages/Projects';
import { Settings } from './pages/Settings';
import { Shared } from './pages/Shared';
import { Empty, Loading } from './ui/kit';
import { Layout } from './ui/Layout';

function App() {
  const [session, setSession] = useState<'unknown' | 'in' | 'out'>('unknown');
  const [error, setError] = useState<ApiError | null>(null);
  const check = useCallback(async () => {
    setError(null);
    try {
      await api('/auth/me');
      setSession('in');
    } catch (e) {
      if ((e as ApiError).status === 401) setSession('out');
      else setError(e as ApiError);
    }
  }, []);
  useEffect(() => {
    void check();
    const signedOut = () => setSession('out');
    window.addEventListener('signed-out', signedOut);
    return () => window.removeEventListener('signed-out', signedOut);
  }, [check]);

  if (session === 'unknown') return <Loading error={error} retry={check} />;
  if (session === 'out') return <Login onDone={() => setSession('in')} />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="projects" element={<Projects />} />
        <Route path="projects/:id" element={<ProjectDetails />} />
        <Route path="projects/:id/edit" element={<EditProject />} />
        <Route path="projects/:id/live" element={<LiveSettings />} />
        <Route path="new" element={<ProjectForm />} />
        <Route path="builds" element={<Builds />} />
        <Route path="builds/:id" element={<BuildDetails />} />
        <Route path="settings" element={<Settings onSignedOut={() => setSession('out')} />} />
        <Route path="help" element={<Help />} />
        <Route path="*" element={<Empty title="الصفحة غير موجودة"><Link to="/" className="text-brand underline">الرئيسية</Link></Empty>} />
      </Route>
    </Routes>
  );
}

// Share links open for anyone, so they never reach the login check.
const shared = /^\/s\/([^/]+)\/?$/.exec(location.pathname)?.[1];

createRoot(document.getElementById('root')!).render(
  <StrictMode>{shared ? <Shared token={shared} /> : <BrowserRouter><App /></BrowserRouter>}</StrictMode>,
);
