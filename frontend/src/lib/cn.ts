import { clsx, type ClassValue } from "clsx";

/** Merge conditional class names. One tiny helper, used everywhere instead
 * of repeating template-literal class logic in every component. */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}
