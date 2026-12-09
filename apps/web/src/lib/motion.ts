import * as React from 'react';
import { motion, useAnimationControls, type HTMLMotionProps, type Transition } from 'motion/react';
import { cn } from '@/lib/utils';

export const SPRING_BOUNCY: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 20,
  mass: 0.85,
};

export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 28,
};

export const SPRING_GENTLE: Transition = {
  type: 'spring',
  stiffness: 320,
  damping: 26,
};

export interface AnimatedNumberProps {
  value: number;
  className?: string;
  format?: (val: number) => string;
}

/**
 * Displays a numeric value immediately for DOM consistency and plays
 * a bouncy spring pop whenever the numeric value changes.
 */
export function AnimatedNumber({ value, className, format }: AnimatedNumberProps): React.ReactElement {
  const controls = useAnimationControls();
  const prevValueRef = React.useRef<number>(value);

  React.useEffect(() => {
    if (prevValueRef.current !== value) {
      prevValueRef.current = value;
      void controls.start({
        scale: [1, 1.16, 1],
        y: [0, -3, 0],
        transition: SPRING_BOUNCY,
      });
    }
  }, [value, controls]);

  const formatted = format ? format(value) : value.toLocaleString();

  return React.createElement(
    motion.span,
    {
      animate: controls,
      className: cn('inline-block tabular-nums origin-center', className),
    },
    formatted
  );
}

export interface BouncyCardProps extends Omit<HTMLMotionProps<'div'>, 'children'> {
  interactive?: boolean;
  delay?: number;
  children?: React.ReactNode;
}

/**
 * Motion-enabled card container with gentle entrance and snappy hover lift when interactive.
 */
export function BouncyCard({
  interactive = false,
  delay = 0,
  className,
  children,
  ...props
}: BouncyCardProps): React.ReactElement {
  return React.createElement(
    motion.div,
    {
      initial: { opacity: 0, y: 10, scale: 0.985 },
      animate: { opacity: 1, y: 0, scale: 1 },
      transition: { ...SPRING_GENTLE, delay },
      whileHover: interactive ? { y: -3, scale: 1.01, transition: SPRING_SNAPPY } : undefined,
      whileTap: interactive ? { scale: 0.99, transition: SPRING_SNAPPY } : undefined,
      className: cn(interactive && 'cursor-pointer', className),
      ...props,
    },
    children
  );
}

export const modalBackdropVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.16 } },
  exit: { opacity: 0, transition: { duration: 0.12 } },
};

export const modalContentVariants = {
  hidden: { opacity: 0, scale: 0.93, y: 12 },
  visible: { opacity: 1, scale: 1, y: 0, transition: SPRING_BOUNCY },
  exit: { opacity: 0, scale: 0.95, y: 8, transition: { duration: 0.14 } },
};

export const pageTransitionProps = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: SPRING_GENTLE,
};
