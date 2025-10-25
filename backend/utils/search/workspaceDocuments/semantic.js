const { DocumentVectors } = require("../../../models/documentVectors");
const { OrganizationConnection } = require("../../../models/organizationConnection");
const { WorkspaceDocument } = require("../../../models/workspaceDocument");
const { embedTextForWorkspace } = require("../../openAi");
const { selectConnector } = require("../../vectordatabases/providers");
const { resolveWorkspaceReadTargets } = require("../../toolHelpers/workspaceCollectionRouter");

async function semanticSearch(workspace, query) {
  const connector = await OrganizationConnection.get({ organization_id: Number(workspace.organization_id) });
  if (!connector) return { documents: [], error: "No connector found for org." };

  // Embed using the workspace's configured model; keep response shape
  let queryVector = null; let err = null;
  try {
    const { vector } = await embedTextForWorkspace({ workspace, input: query });
    queryVector = vector;
  } catch (e) {
    err = e?.message || String(e);
  }
  if (err || !Array.isArray(queryVector)) return { documents: [], error: err || "Failed to embed query." };

  const vectorDb = selectConnector(connector);
  const { readTargetName } = resolveWorkspaceReadTargets({ baseName: workspace.fname, workspace });

  // Execute similarity search against the resolved read target
  const searchResults = await vectorDb.similarityResponse(readTargetName, queryVector);

  const matchingDocumentVectors = await DocumentVectors.where({ vectorId: { in: searchResults?.vectorIds || [] } });
  const docDbIds = new Set();
  matchingDocumentVectors.forEach((record) => docDbIds.add(record.document_id));

  const docDbIdArray = Array.from(docDbIds);
  const documents = await WorkspaceDocument.where({ id: { in: docDbIdArray } });
  return { documents, error: null };
}

module.exports = { semanticSearch };
