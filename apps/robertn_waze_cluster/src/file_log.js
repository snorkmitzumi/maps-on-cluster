// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * car-test only (not for the PR): the app's log lines also written to files
 * another app can read, as "<ISO time> <LEVEL> <message>" lines: the app's
 * working directory and /tmp, each maps-on-cluster.log, kept under MAX_BYTES
 * (the older half in .1). On a head unit whose DLT capture fails these are
 * the app's only lines. It also notes the process's end: a signal, an
 * uncaught error, exit.
 *
 *   const log = fileLog(logger, { dirs })   the same methods, written through
 *   log.alive(() => 'text')                 a line every ALIVE_MS while it runs
 */
const fs = require('fs');
const path = require('path');

const NAME = 'maps-on-cluster.log';
const MAX_BYTES = 512 * 1024;
const ALIVE_MS = 60000;

function fileLog(logger, o) {
    const opts = o || {};
    /* WOC_NO_FILE_LOG: none (the offline tests) */
    const dirs = process.env.WOC_NO_FILE_LOG ? [] : opts.dirs || [process.cwd(), '/tmp'];
    const files = dirs.map((d) => path.join(d, NAME));
    const broken = {};
    const write = (level, msg) => {
        const line = `${new Date().toISOString()} ${level} ${msg}\n`;
        files.forEach((f) => {
            try {
                let size = 0;
                try {
                    size = fs.statSync(f).size;
                } catch (e) {
                    size = 0;
                }
                if (size + line.length > MAX_BYTES) {
                    fs.renameSync(f, `${f}.1`);
                }
                fs.appendFileSync(f, line, { mode: 0o644 });
                try {
                    fs.chmodSync(f, 0o644);
                } catch (e) {
                    /* not ours to change */
                }
                delete broken[f];
            } catch (e) {
                if (!broken[f]) {
                    broken[f] = true;
                    logger.warn(`file log: ${f} not written: ${e && e.code || e && e.message}`);
                }
            }
        });
    };
    const out = {};
    ['error', 'warn', 'info', 'verbose', 'debug'].forEach((level) => {
        out[level] = (msg) => {
            write(level.toUpperCase(), msg);
            if (typeof logger[level] === 'function') {
                logger[level](msg);
            }
        };
    });
    out.files = files;
    out.alive = (what) => {
        const t = setInterval(() => {
            let text = '';
            try {
                text = what();
            } catch (e) {
                text = `(${e && e.message})`;
            }
            write('INFO', `alive: pid ${process.pid}, up ${Math.round(process.uptime())} s, rss ${Math.round(process.memoryUsage().rss / 1048576)} MB; ${text}`);
        }, opts.aliveMs || ALIVE_MS);
        if (t.unref) {
            t.unref();
        }
    };
    if (!opts.noProcess) {
        /* noted, and the process ends as it would have: by its other
         * handlers (the SDK's), else as the signal's default */
        [['SIGTERM', 15], ['SIGINT', 2], ['SIGHUP', 1]].forEach(([sig, n]) => {
            const on = () => {
                write('WARN', `process: ${sig} received`);
                if (process.listenerCount(sig) === 1) {
                    process.exit(128 + n);
                }
            };
            process.on(sig, on);
        });
        process.on('uncaughtException', (err) => {
            write('ERROR', `process: uncaught ${err && err.stack || err}`);
            process.exit(1);
        });
        process.on('unhandledRejection', (err) => write('WARN', `process: unhandled rejection ${err && err.stack || err}`));
        process.on('exit', (code) => write('WARN', `process: exit ${code}`));
    }
    write('INFO', `process: pid ${process.pid} started, node ${process.version}, cwd ${process.cwd()}, argv ${process.argv.slice(2).join(' ')}`);
    return out;
}

module.exports = { fileLog, NAME, MAX_BYTES };
