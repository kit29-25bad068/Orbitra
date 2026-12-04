import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

configure({ asyncUtilTimeout: 5000 });

if (typeof window !== 'undefined') {
  window.scrollTo = () => {};
}

afterEach(async () => {
  cleanup();
  window.location.hash = '';
  await new Promise((resolve) => setTimeout(resolve, 0));
});
