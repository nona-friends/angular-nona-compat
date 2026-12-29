// Bound only in native workspaces with a possible zero-argument select().
// The private names let this preamble coexist with the GTK drop policy.
import {define} from 'nona:ffi'

const selectionWindows = define('libgtk-4.so.1','gtk_window_get_toplevels','ptr()')
const selectionCount = define('libgio-2.0.so.0','g_list_model_get_n_items','u32(ptr)')
const selectionItem = define('libgio-2.0.so.0','g_list_model_get_item','ptr(ptr,u32)')
const selectionUnref = define('libgobject-2.0.so.0','g_object_unref','void(ptr)')
const selectionFocus = define('libgtk-4.so.1','gtk_window_get_focus','ptr(ptr)')
const selectionIsA = define('libgobject-2.0.so.0','g_type_check_instance_is_a','i32(ptr,ptr)')
const selectionType = define('libgtk-4.so.1','gtk_text_get_type','ptr()')
const selectionEntry = define('libgtk-4.so.1','gtk_entry_get_type','ptr()')
const selectionAncestor = define('libgtk-4.so.1','gtk_widget_get_ancestor','ptr(ptr,ptr)')
const selectionLast = define('libgtk-4.so.1','gtk_widget_get_last_child','ptr(ptr)')
const selectionPrevious = define('libgtk-4.so.1','gtk_widget_get_prev_sibling','ptr(ptr)')
const selectionVisible = define('libgtk-4.so.1','gtk_text_get_visibility','i32(ptr)')
const selectionRegion = define('libgtk-4.so.1','gtk_editable_select_region','void(ptr,i32,i32)')

// The toplevel list and focus are borrowed. Hold the window only for
// this operation. No editable text or selected contents cross the FFI.
function nativeSelectText(index,count) {
  const windows = selectionWindows()
  if (!windows || selectionCount(windows) !== 1) throw Error('Selection requires one GTK window')
  const owner = selectionItem(windows,0)
  if (!owner) throw Error('Missing GTK selection window')
  try {
    const focus = selectionFocus(owner)
    if (!focus || !selectionIsA(focus,selectionType()) || !selectionVisible(focus)) return
    const entryType = selectionEntry()
    const active = selectionAncestor(focus,entryType)
    if (!active) return
    // Nona 0.38 orders the controls' clipping wrappers in the same order
    // as the frame, including after moves. Never select an unrelated field
    // if focus was refused, redirected or the two trees disagree.
    let seen = 0, requested = 0
    const stack = [owner]
    while (stack.length) {
      const widget = stack.pop()
      if (selectionIsA(widget,entryType)) {
        if (seen === index) requested = widget
        seen++
        continue
      }
      for (let child = selectionLast(widget); child; child = selectionPrevious(child)) stack.push(child)
    }
    if (seen === count && active === requested && selectionFocus(owner) === focus) {
      selectionRegion(focus,0,-1)
    }
  } finally { selectionUnref(owner) }
}
