import { headDescriptors, publicHead } from "../../src/crawling/head";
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
  return data(
    {
      ...response.model,
      head: publicHead(context.forum.origin, { kind: "posts" }),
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
