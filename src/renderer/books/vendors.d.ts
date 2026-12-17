declare module 'foliate-js/epub.js' {
  export class EPUB {
    constructor(loader: unknown)
    init(): Promise<import('./types').Ebook>
  }
}
declare module 'foliate-js/mobi.js' {
  export class MOBI {
    constructor(options: { unzlib: unknown })
    open(file: File): Promise<import('./types').Ebook>
  }
  export function isMOBI(file: File): Promise<boolean>
}
declare module 'foliate-js/fb2.js' {
  export function makeFB2(file: Blob): Promise<import('./types').Ebook>
}
declare module 'mammoth/mammoth.browser' {
  import mammoth from 'mammoth'
  export default mammoth
}
