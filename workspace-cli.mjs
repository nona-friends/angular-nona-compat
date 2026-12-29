#!/usr/bin/env node
import {runWorkspace} from './workspace/compile.mjs'
import {NativeRequirementsError} from './workspace/requirements.mjs'

try {
  await runWorkspace(true)
} catch (error) {
  if (!(error instanceof NativeRequirementsError)) throw error
  console.error(error.message)
  process.exitCode = 2
}
