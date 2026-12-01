// The auth dialogs render on a fixed white surface, but the base Button
// variants take their colours from theme tokens — in dark mode that gives
// white-on-white outline buttons and a grey primary. These pin the colours
// so buttons in those dialogs read correctly in both themes. (Indigo is
// re-skinned to the client brand red by [data-client-brand] in globals.css.)
export const LIGHT_OUTLINE_BUTTON =
  "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-200 dark:bg-white dark:hover:bg-slate-50";

export const PRIMARY_BUTTON =
  "bg-indigo-700 text-white hover:bg-indigo-800 disabled:bg-indigo-700";

export const DANGER_BUTTON =
  "bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-700";
