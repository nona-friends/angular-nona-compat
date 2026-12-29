// Included only in Linux bundles that opt in and match a cancellation pair.
// Nona compiles these literal declarations into the ELF import table.
import {define} from 'nona:ffi'

const topLevels = define('libgtk-4.so.1','gtk_window_get_toplevels','ptr()')
const firstChild = define('libgtk-4.so.1','gtk_widget_get_first_child','ptr(ptr)')
const sibling = define('libgtk-4.so.1','gtk_widget_get_next_sibling','ptr(ptr)')
const controllers = define('libgtk-4.so.1','gtk_widget_observe_controllers','ptr(ptr)')
const dropType = define('libgtk-4.so.1','gtk_drop_target_get_type','ptr()')
const asyncDropType = define('libgtk-4.so.1','gtk_drop_target_async_get_type','ptr()')
const getActions = define('libgtk-4.so.1','gtk_drop_target_get_actions','u32(ptr)')
const setActions = define('libgtk-4.so.1','gtk_drop_target_set_actions','void(ptr,u32)')
const getAsyncActions = define('libgtk-4.so.1','gtk_drop_target_async_get_actions','u32(ptr)')
const setAsyncActions = define('libgtk-4.so.1','gtk_drop_target_async_set_actions','void(ptr,u32)')
const getPhase = define('libgtk-4.so.1','gtk_event_controller_get_propagation_phase','i32(ptr)')
const setPhase = define('libgtk-4.so.1','gtk_event_controller_set_propagation_phase','void(ptr,i32)')
const countItems = define('libgio-2.0.so.0','g_list_model_get_n_items','u32(ptr)')
const getItem = define('libgio-2.0.so.0','g_list_model_get_item','ptr(ptr,u32)')
const instanceOf = define('libgobject-2.0.so.0','g_type_check_instance_is_a','i32(ptr,ptr)')
const unref = define('libgobject-2.0.so.0','g_object_unref','void(ptr)')

const nativeDropPolicy = (() => {
  let enabled = false, closed = false, windowHandle = 0
  let syncType = 0, deferredType = 0

  function disableTargets(widget) {
    const list = controllers(widget)
    if (!list) throw Error('Cannot inspect GTK controllers')
    try {
      const count = countItems(list)
      for (let i = 0; i < count; i++) {
        const item = getItem(list,i)
        if (!item) throw Error('GTK controller list changed during inspection')
        try {
          // GTK has a separate crossing path. Disabling ordinary event
          // propagation alone still allowed COPY on GTK 4.14.5.
          if (instanceOf(item,syncType)) {
            if (getActions(item)) setActions(item,0)
            if (getActions(item)) throw Error('Failed to disable GTK drop actions')
          } else if (instanceOf(item,deferredType)) {
            if (getAsyncActions(item)) setAsyncActions(item,0)
            if (getAsyncActions(item)) throw Error('Failed to disable GTK async drop actions')
          } else continue
          if (getPhase(item) !== 0) setPhase(item,0)
          if (getPhase(item) !== 0) throw Error('Failed to disable a GTK drop target')
        } finally { unref(item) }
      }
    } finally { unref(list) }
  }
  function refresh() {
    if (closed || !windowHandle) return
    const stack = [windowHandle]
    while (stack.length) {
      const widget = stack.pop()
      disableTargets(widget)
      for (let child = firstChild(widget); child; child = sibling(child)) stack.push(child)
    }
  }
  return {
    enable() {
      if (closed || enabled) throw Error('Expected a single GTK drop policy')
      enabled = true
    },
    attach() {
      if (!enabled || closed || windowHandle) throw Error('Missing or repeated GTK drop policy')
      // This target has one Nona window. Never guess which toplevel owns
      // the application. The model is borrowed and its item is a strong ref.
      const windows = topLevels()
      if (!windows || countItems(windows) !== 1) throw Error('Expected exactly one GTK toplevel')
      syncType = dropType()
      deferredType = asyncDropType()
      if (!syncType || !deferredType) throw Error('GTK drop types are unavailable')
      windowHandle = getItem(windows,0)
      if (!windowHandle) throw Error('Missing GTK toplevel')
      refresh()
    },
    refresh,
    dispose() {
      closed = true
      const owned = windowHandle
      windowHandle = 0
      if (owned) unref(owned)
    },
  }
})()
