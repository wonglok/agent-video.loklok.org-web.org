import { BrowserRouter, Routes, Route } from "react-router";
import HomePage from "../pages/HomePage";
import ProjectPage from "../pages/ProjectPage";
import FilesPage from "../pages/FilesPage";
import InstanceBadge from "./InstanceBadge";
import LockBanner from "./LockBanner";
import CompatibilityNotice, { isBrowserSupported } from "./CompatibilityNotice";

export default function App() {
  const supported = isBrowserSupported();

  if (!supported) {
    return (
      <BrowserRouter>
        <CompatibilityNotice />
      </BrowserRouter>
    );
  }

  return (
    <BrowserRouter>
      <LockBanner />
      <InstanceBadge />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/project/:projectId" element={<ProjectPage />} />
        <Route path="/files" element={<FilesPage />} />
      </Routes>
    </BrowserRouter>
  );
}
