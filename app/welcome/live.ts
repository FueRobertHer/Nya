import { useSyncExternalStore } from 'react';

const never = () => () => {};

/** Whether the page's code is running: false on the server and as the browser
 *  takes the page over, then true. The controls are off until it is, so
 *  without a script none is left saying something its drawing doesn't, and one
 *  the browser filled in from an earlier visit goes back to what is drawn. */
export const useLive = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false
  );
