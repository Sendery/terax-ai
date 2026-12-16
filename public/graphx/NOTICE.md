# GraphX in Terax

Source: https://github.com/Sendery/graphx
Pinned commit: ae2227be27ba8e3fd1524662c012a8cab7694c19
Upstream package version: 1.9.0 (tag v1.9.0).
engine.js is upstream dist/graphx.bundle.min.js with the trailing-whitespace
sequences inside JavaScript template literals encoded as escapes; their string
values are unchanged. scripts/graphx-engine.mjs vendors it, checks it and keeps
this record and src/modules/graphx/engine.json current.
Bundled SHA-256: 3edf8622ee24f2e20bc67f1f2eba5f8e73e84a84cb538483b5d6f4d1301f8f4c
Upstream SHA-256: a8f4b171dcf551a5116929361053f5f9237de260a22db4a37bdecf769e12e333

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
