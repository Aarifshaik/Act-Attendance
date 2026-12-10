import { Toaster as SonnerToaster, type ToasterProps } from 'sonner';
import { useTheme } from '@/contexts/ThemeContext';

export function Toaster({ ...props }: ToasterProps) {
  const { theme } = useTheme();

  return (
    <SonnerToaster
      theme={theme}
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
