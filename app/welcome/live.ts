import { useSyncExternalStore } from 'react';

const never = () => () => {};

/** Whether the page's code is running: false on the server and as the browser
 *  takes the page over, then true. The controls are off until it is, so none
 *  is left saying something its drawing doesn't. */
export const useLive = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false
  );
