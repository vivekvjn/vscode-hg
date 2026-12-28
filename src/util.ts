/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ben Crowl. All rights reserved.
 *  Original Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Event, window } from 'vscode';
import * as nodePath from 'path';
import * as fs from 'fs';
import * as tmp from 'tmp';

export function log(...args: any[]): void {
  console.log.apply(console, ['hg:', ...args]);
}

export interface IDisposable {
  dispose(): void;
}

export function dispose<T extends IDisposable>(disposables: T[]): T[] {
  disposables.forEach((d) => d.dispose());
  return [];
}

export function toDisposable(dispose: () => void): IDisposable {
  return { dispose };
}

function combinedDisposable(disposables: IDisposable[]): IDisposable {
  return toDisposable(() => dispose(disposables));
}

export const EmptyDisposable = toDisposable(() => null);

export function filterEvent<T>(
  event: Event<T>,
  filter: (e: T) => boolean,
): Event<T> {
  return (listener, thisArgs = null, disposables?) =>
    event((e) => filter(e) && listener.call(thisArgs, e), null, disposables);
}

export const onDidFocusWindow = filterEvent(
  window.onDidChangeWindowState,
  (e) => e.focused,
);

export function anyEvent<T>(...events: Event<T>[]): Event<T> {
  return (listener, thisArgs = null, disposables?) => {
    const result = combinedDisposable(
      events.map((event) => event((i) => listener.call(thisArgs, i))),
    );

    if (disposables) {
      disposables.push(result);
    }

    return result;
  };
}

export function done<T>(promise: Promise<T>): Promise<void> {
  return promise.then<void>(() => void 0, <any>(() => void 0));
}

export function once<T>(event: Event<T>): Event<T> {
  return (listener, thisArgs = null, disposables?) => {
    const result = event(
      (e) => {
        result.dispose();
        return listener.call(thisArgs, e);
      },
      null,
      disposables,
    );

    return result;
  };
}

export function eventToPromise<T>(event: Event<T>): Promise<T> {
  return new Promise((c) => once(event)(c));
}

export function groupBy<T>(
  arr: T[],
  fn: (el: T) => string,
): { [key: string]: T[] } {
  return arr.reduce((result, el) => {
    const key = fn(el);
    result[key] = [...(result[key] || []), el];
    return result;
  }, Object.create(null));
}

export function partition<T>(
  array: T[],
  fn: (el: T, i: number, ary: T[]) => boolean,
): [T[], T[]] {
  return array.reduce(
    (result: [T[], T[]], element: T, i: number) => {
      if (fn(element, i, array)) {
        result[0].push(element);
      } else {
        result[1].push(element);
      }
      return result;
    },
    <[T[], T[]]>[[], []],
  );
}

function isWindowsPath(path: string): boolean {
  return /^[a-zA-Z]:\\/.test(path);
}

/**
 * Is `child` the same as, or inside, `parent`? Unlike comparing strings, this
 * ignores case on Windows, where VS Code has `c:\` but hg has `C:\`.
 */
export function isSameOrInside(
  parent: string,
  child: string,
  { relative, isAbsolute, sep }: nodePath.PlatformPath = nodePath,
): boolean {
  const relativePath = relative(parent, child);
  return (
    relativePath !== '..' &&
    !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath) // on another drive
  );
}

export async function writeToTempFile(
  contents: Buffer,
  disposables?: IDisposable[],
): Promise<string> {
  const tempFile = await createTempFile();
  await new Promise<void>((c, e) =>
    fs.writeFile(tempFile.fsPath, contents, (err) => (err ? e(err) : c())),
  );
  if (disposables) {
    disposables.push(tempFile);
  }
  return tempFile.fsPath;
}

export function pathEquals(a: string, b: string): boolean {
  // Windows is case insensitive
  if (isWindowsPath(a)) {
    a = a.toLowerCase();
    b = b.toLowerCase();
  }

  return a === b;
}

async function createTempFile(): Promise<{
  fsPath: string;
  dispose: () => void;
}> {
  const [fsPath, dispose] = await new Promise<[string, () => void]>((c, e) => {
    tmp.file({ discardDescriptor: true }, (err, path, _, cleanupCallback) => {
      if (err) {
        return e(err);
      }

      c([path, cleanupCallback]);
    });
  });

  return { fsPath, dispose };
}

export function asciiOnly(text: string): boolean {
  return [...text].every((c) => c.charCodeAt(0) < 0x80);
}

export async function delay(millis: number): Promise<any> {
  return new Promise((c, _e) => setTimeout(c, millis));
}
