#!/usr/bin/env node
import { install } from './install.mjs'

try {
  await install()
} catch (e) {
  console.error(`\nInstallation impossible : ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
}
