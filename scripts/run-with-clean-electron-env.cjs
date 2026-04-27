const { spawn } = require('node:child_process');

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Usage: node run-with-clean-electron-env.cjs <command> [...args]');
  process.exit(1);
}

const [command, ...commandArgs] = args;
let resolvedCommand = command;
let resolvedArgs = commandArgs;
if (command === 'electron') {
  resolvedCommand = require('electron');
} else if (command === 'electronmon') {
  // Running the CLI via node avoids Windows ENOENT issues for .cmd shims.
  resolvedCommand = process.execPath;
  resolvedArgs = [require.resolve('electronmon/bin/cli.js'), ...commandArgs];
}
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(resolvedCommand, resolvedArgs, {
  stdio: 'inherit',
  shell: false,
  env
});

child.on('error', (error) => {
  console.error(`Failed to start ${command}: ${error.message}`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 0);
});
