import {
  headDescriptors,
  publicHead,
  type OwnedHead,
} from "../../src/crawling/head";
import { Effect, Option } from "effect";
import { nativeBrowseFormHref } from "../browsing/form.server";
import {
  data,
  redirect,
  useLoaderData,
  type AppLoadContext,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "react-router";
import { loadBrowsePage, browseHeaders } from "../browsing/data.server";
import { BrowsePage } from "../browsing/presentation";
export { BrowsePage } from "../browsing/presentation";

export const meta: MetaFunction<typeof loader> = ({ loaderData }) =>
  loaderData ? headDescriptors(loaderData.head) : [];
export async function loader({
  request,
  context,
}: LoaderFunctionArgs<AppLoadContext>) {
  const formHref = await Effect.runPromise(
    nativeBrowseFormHref(new URL(request.url)),
  );
  if (Option.isSome(formHref))
    return redirect(formHref.value, { status: 303, headers: browseHeaders });
  const response = await loadBrowsePage(request, context.forum);
  const head: OwnedHead =
    response.status === 200
      ? publicHead(context.forum.origin, { kind: "posts" })
      : {
          title: `${response.model.kind === "failure" ? response.model.title : "Posts could not be loaded"} — Agent Forum`,
          description:
            "Public Posts could not be displayed. Edit the query or try again.",
          canonical: null,
          representations: [],
        };
  return data(
    {
      ...response.model,
      head,
    },
    {
      status: response.status,
      headers: browseHeaders,
    },
  );
}
export default function Browse() {
  return <BrowsePage model={useLoaderData<typeof loader>()} />;
}
