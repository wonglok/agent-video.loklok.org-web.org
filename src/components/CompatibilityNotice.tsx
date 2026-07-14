import { isFileSystemAccessSupported } from "../lib/backup";

export function isBrowserSupported(): boolean {
  return isFileSystemAccessSupported();
}

export default function CompatibilityNotice() {
  if (isFileSystemAccessSupported()) return null;

  return (
    <div className="flex items-center justify-center min-h-svh p-8">
      <div className="text-center max-w-md p-12 glass rounded-3xl shadow-lg">
        <div className="text-text-tertiary mb-5">
          <svg
            width="48"
            height="48"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="mx-auto"
          >
            <circle
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <path
              d="M12 8v4M12 16h.01"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
        <h1 className="text-[22px] font-semibold text-text-primary mb-3">
          Browser Not Supported
        </h1>
        <p className="text-text-secondary text-[15px] leading-relaxed mb-2">
          This application requires the <strong>File System Access API</strong>,
          which your current browser does not support.
        </p>
        <p className="mt-5 p-4 bg-black/[0.025] rounded-xl text-sm text-text-secondary">
          Please open this page in <strong>Google Chrome</strong> on{" "}
          <strong>macOS</strong> or <strong>Windows</strong> to access all
          features.
        </p>
        <div className="mt-7">
          <a
            href="https://www.google.com/chrome/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block px-7 py-3 text-sm font-semibold text-white rounded-2xl btn-gradient transition-all hover:-translate-y-px"
          >
            Download Google Chrome
          </a>
        </div>
      </div>
    </div>
  );
}
