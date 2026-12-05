# GraphX in Terax

Source: https://github.com/Sendery/graphx
Pinned commit: bb099ee0033e58da99ae06df1ef4e30f2e0e6968
Upstream package version: 1.9.0.
engine.js is upstream dist/graphx.bundle.min.js with the trailing-whitespace
sequences inside JavaScript template literals encoded as escapes; their string
values are unchanged. scripts/graphx-engine.mjs vendors it, checks it and keeps
this record and src/modules/graphx/engine.json current.
Bundled SHA-256: 5758927f35f78725cf3cb89e22d4ed8c7cee08c7051c319e8092c3057eceb414
Upstream SHA-256: b60571d33f50dbbdecce56ced960712082d8950a931abcc27f473ef604347931

Integration requested by the owner of Sendery/graphx. Upstream contains no LICENSE file
and its package declares no license; Terax does not assign an invented license to it.
Retain this provenance and obtain an explicit upstream license before independent
redistribution outside that authorization.

The bundle includes ELK / elkjs 0.12.0, Eclipse Public License 2.0.
ELK source: https://github.com/kieler/elkjs/tree/0.12.0
ELK license files here are copied unchanged from the published elkjs 0.12.0 package.
The original vendor copyright notices follow:

/*******************************************************************************
 * Copyright (c) 2017 Kiel University and others.
 *
 * This program and the accompanying materials are made available under the
 * terms of the Eclipse Public License 2.0 which is available at
 * https://www.eclipse.org/legal/epl-2.0.
 *
 * This Source Code may also be made available under the following Secondary
 * Licenses when the conditions for such availability set forth in the Eclipse
 * Public License v. 2.0 are satisfied: GPL-3.0 which is available at
 * https://www.gnu.org/licenses/gpl-3.0-standalone.html.
 *
 * SPDX-License-Identifier: EPL-2.0 OR GPL-3.0-or-later
 *******************************************************************************/

/*******************************************************************************
 * Copyright (c) 2021 Kiel University and others.
 *
 * This program and the accompanying materials are made available under the
 * terms of the Eclipse Public License 2.0 which is available at
 * https://www.eclipse.org/legal/epl-2.0.
 *
 * This Source Code may also be made available under the following Secondary
 * Licenses when the conditions for such availability set forth in the Eclipse
 * Public License v. 2.0 are satisfied: GPL-3.0 which is available at
 * https://www.gnu.org/licenses/gpl-3.0-standalone.html.
 *
 * SPDX-License-Identifier: EPL-2.0 OR GPL-3.0-or-later
 *******************************************************************************/
