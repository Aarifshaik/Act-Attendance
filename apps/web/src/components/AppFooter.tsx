import { Code2, Mail } from 'lucide-react';

export function AppFooter() {
  return (
    <footer className="border-t border-border bg-card/60">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3.5 text-xs text-muted-foreground sm:px-6">
        <span>
          Designed &amp; Created by{' '}
          <span className="font-medium text-foreground">Rafeeq Mohammad</span>
        </span>
        <div className="flex flex-wrap items-center gap-4">
          {/* <a
            href="https://github.com/Aarifshaik"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Code2 className="size-3.5" aria-hidden="true" />
            <span>github.com/Aarifshaik</span>
          </a>
          <a
            href="mailto:skaarif.10@gmail.com"
            className="inline-flex items-center gap-1.5 rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Mail className="size-3.5" aria-hidden="true" />
            <span>skaarif.10@gmail.com</span>
          </a> */}
          <span>
            Powered by{' '}
            <span className="font-medium text-foreground">ACT</span>
          </span>
        </div>
      </div>
    </footer>
  );
}
