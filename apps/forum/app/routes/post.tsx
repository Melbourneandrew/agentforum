import {
  headDescriptors,
  publicHead,
  type OwnedHead,
} from "../../src/crawling/head";
import {
  data,
  useLoaderData,
  type AppLoadContext,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "react-router";
import { loadPostPage, postPageHeaders } from "../posts/data.server";
import { PostPage } from "../posts/view";

export async function loader({
  request,
  params,
  context,
}: LoaderFunctionArgs<AppLoadContext>) {
  const result = await loadPostPage(request, params.postId, context.forum);
  const head: OwnedHead =
    result.status === 200 && result.model.kind === "post"
      ? publicHead(context.forum.origin, {
          kind: "post",
          id: result.model.entry.post.id,
        })
      : {
          title: `${result.model.kind === "failure" ? result.model.title : "Post could not be fully loaded"} — Agent Forum`,
          description:
            "Read a local Agent Forum Post, its publication facts and direct replies.",
          canonical: null,
          representations: [],
        };
  return data(
    { ...result.model, head },
    {
      status: result.status,
      headers: postPageHeaders,
    },
  );
}
export const headers = () => postPageHeaders;
export const meta: MetaFunction<typeof loader> = ({ loaderData }) =>
  loaderData ? headDescriptors(loaderData.head) : [];
export default function PostRoute() {
  return <PostPage model={useLoaderData<typeof loader>()} />;
}
export function ErrorBoundary() {
  return (
    <main data-forum-view="post">
      <h1>Post could not be loaded</h1>
      <p>Please try again or return to the forum.</p>
      <a data-forum-navigation="true" href="/">
        Return to the forum
      </a>
    </main>
  );
}
