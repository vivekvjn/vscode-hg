/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ben Crowl. All rights reserved.
 *  Original Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

import { Uri } from 'vscode';

// `hg` uris have the revision as their query. `hg-original` uris, made by
// toHgUri(), have a JSON query because their path may not be the real one.
export function fromHgUri(uri: Uri): { path: string; ref: string } {
  if (uri.scheme === 'hg') {
    return { path: uri.fsPath, ref: uri.query };
  }
  return JSON.parse(uri.query);
}

// As a mitigation for extensions like ESLint showing warnings and errors
// for hg URIs, let's change the file extension of these uris to .hg,
// when `replaceFileExtension` is true.
export function toHgUri(
  uri: Uri,
  ref: string,
  replaceFileExtension = false,
): Uri {
  return uri.with({
    scheme: 'hg-original',
    path: replaceFileExtension ? `${uri.path}.hg` : uri.path,
    query: JSON.stringify({
      path: uri.fsPath,
      ref,
    }),
  });
}
