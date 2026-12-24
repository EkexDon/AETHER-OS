/** The page open in the browser view, for features outside of it. */
interface WebPage {
  url: string;
  title: string;
}

let page: WebPage | null = null;

export const setCurrentPage = (next: WebPage | null): void => {
  page = next;
};

export const currentPage = (): WebPage | null => page;
