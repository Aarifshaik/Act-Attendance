import { Toaster as SonnerToaster, type ToasterProps } from 'sonner';

export function Toaster({ ...props }: ToasterProps) {
  return (
    <SonnerToaster
      theme="light"
      position="bottom-right"
      richColors
      closeButton
      toastOptions={{
        classNames: {
          toast: 'bg-card text-card-foreground border-border shadow-lg rounded-lg font-sans',
          title: 'text-sm font-medium',
          description: 'text-xs text-muted-foreground',
        },
      }}
      {...props}
    />
  );
}
