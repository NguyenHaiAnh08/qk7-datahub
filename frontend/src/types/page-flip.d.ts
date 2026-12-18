declare module 'page-flip/dist/js/page-flip.module.js' {
  export type FlipSizeType = 'fixed' | 'stretch';
  export type FlipCornerType = 'top' | 'bottom';
  export type FlipOrientation = 'portrait' | 'landscape';
  export type FlipStateType = 'user_fold' | 'fold_corner' | 'flipping' | 'read';

  export interface PageFlipSettings {
    startPage?: number;
    size?: FlipSizeType;
    width: number;
    height: number;
    minWidth?: number;
    maxWidth?: number;
    minHeight?: number;
    maxHeight?: number;
    drawShadow?: boolean;
    flippingTime?: number;
    usePortrait?: boolean;
    startZIndex?: number;
    autoSize?: boolean;
    maxShadowOpacity?: number;
    showCover?: boolean;
    mobileScrollSupport?: boolean;
    clickEventForward?: boolean;
    useMouseEvents?: boolean;
    swipeDistance?: number;
    showPageCorners?: boolean;
    disableFlipByClick?: boolean;
  }

  export interface PageFlipEvent<T = unknown> {
    data: T;
    object: PageFlip;
  }

  export class PageFlip {
    constructor(element: HTMLElement, settings: PageFlipSettings);
    loadFromHTML(items: NodeListOf<HTMLElement> | HTMLElement[]): void;
    loadFromImages(imagesHref: string[]): void;
    updateFromHtml(items: NodeListOf<HTMLElement> | HTMLElement[]): void;
    updateFromImages(imagesHref: string[]): void;
    update(): void;
    clear(): void;
    destroy(): void;
    turnToPrevPage(): void;
    turnToNextPage(): void;
    turnToPage(page: number): void;
    flipNext(corner?: FlipCornerType): void;
    flipPrev(corner?: FlipCornerType): void;
    flip(page: number, corner?: FlipCornerType): void;
    getPageCount(): number;
    getCurrentPageIndex(): number;
    getOrientation(): FlipOrientation;
    getState(): FlipStateType;
    getRender(): {
      render?: (...args: unknown[]) => void;
      drawFrame?: (...args: unknown[]) => void;
      finishAnimation?: () => void;
    };
    getPageCollection(): {
      destroy?: () => void;
      getCurrentSpreadIndex?: () => number;
      getSpreadIndexByPage?: (pageIdx: number) => number | null;
    };
    on(event: 'flip', cb: (e: PageFlipEvent<number>) => void): this;
    on(event: 'changeOrientation', cb: (e: PageFlipEvent<FlipOrientation>) => void): this;
    on(event: 'changeState', cb: (e: PageFlipEvent<FlipStateType>) => void): this;
    on(event: 'init', cb: (e: PageFlipEvent<{ page: number; mode: FlipOrientation }>) => void): this;
    on(event: string, cb: (e: PageFlipEvent<any>) => void): this;
    off(event: string): void;
  }
}
