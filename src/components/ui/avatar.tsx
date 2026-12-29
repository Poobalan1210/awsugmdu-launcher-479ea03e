import * as React from "react";
import * as AvatarPrimitive from "@radix-ui/react-avatar";

import { cn } from "@/lib/utils";

const Avatar = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Root
    ref={ref}
    className={cn("relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full", className)}
    {...props}
  />
));
Avatar.displayName = AvatarPrimitive.Root.displayName;

/**
 * The photo, over the fallback. A plain image rather than Radix's, which
 * downloads every photo on the page at once, even far below the screen.
 */
const AvatarImage = React.forwardRef<HTMLImageElement, React.ImgHTMLAttributes<HTMLImageElement>>(
  ({ src, ...props }, ref) => (src ? <LazyPhoto key={src} ref={ref} src={src} {...props} /> : null),
);
AvatarImage.displayName = "AvatarImage";

const LazyPhoto = React.forwardRef<HTMLImageElement, React.ImgHTMLAttributes<HTMLImageElement>>(
  ({ className, onLoad, alt = "", ...props }, ref) => {
    const [loaded, setLoaded] = React.useState(false);
    return (
      <img
        ref={ref}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={(event) => { setLoaded(true); onLoad?.(event); }}
        className={cn("absolute inset-0 aspect-square h-full w-full", loaded ? "[&+*]:invisible" : "opacity-0", className)}
        {...props}
      />
    );
  },
);
LazyPhoto.displayName = "LazyPhoto";

const AvatarFallback = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Fallback>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Fallback>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Fallback
    ref={ref}
    className={cn("flex h-full w-full items-center justify-center rounded-full bg-muted", className)}
    {...props}
  />
));
AvatarFallback.displayName = AvatarPrimitive.Fallback.displayName;

export { Avatar, AvatarImage, AvatarFallback };
