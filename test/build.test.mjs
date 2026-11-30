import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  build,
  createPageAssetResolver,
  createPageImageResolver,
  getArticleSocialImage,
  getFingerprintedFilename,
  parseFrontMatter,
  renderMarkdown,
  validateArticleMetadata,
  validateAssetOutputPaths,
} from "../scripts/build.mjs";

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const articlePath = "writing/let-the-browser-do-it-for-you";
const sourceArticleDirectory = path.join(rootDirectory, "content", articlePath);
const outputArticleDirectory = path.join(rootDirectory, "dist", articlePath);
const privacySourcePath = path.join(rootDirectory, "content/privacy/index.md");

await build({ silent: true });

const [distFiles, articleDistFiles] = await Promise.all([
  readdir(path.join(rootDirectory, "dist")),
  readdir(outputArticleDirectory),
]);
const stylesheetFilename = distFiles.find((file) =>
  /^styles\.[a-f0-9]{12}\.css$/u.test(file),
);
const faviconFilename = distFiles.find((file) =>
  /^favicon\.[a-f0-9]{12}\.svg$/u.test(file),
);
const fingerprintedArticleImageFilename = articleDistFiles.find((file) =>
  /^browser\.[a-f0-9]{12}\.png$/u.test(file),
);
const socialArticleImageFilename = articleDistFiles.find((file) =>
  /^browser-social\.[a-f0-9]{12}\.png$/u.test(file),
);
const responsiveArticleImageFilenames = articleDistFiles
  .filter((file) =>
    /^browser-(?:320|640|1120)w\.[a-f0-9]{12}\.(?:png|webp)$/u.test(
      file,
    ),
  )
  .sort();

assert.ok(stylesheetFilename);
assert.ok(faviconFilename);
assert.ok(fingerprintedArticleImageFilename);
assert.ok(socialArticleImageFilename);
assert.equal(responsiveArticleImageFilenames.length, 6);

function getResponsiveArticleImageFilename(width, format) {
  const filename = responsiveArticleImageFilenames.find(
    (candidate) =>
      candidate.startsWith(`browser-${width}w.`) &&
      candidate.endsWith(`.${format}`),
  );

  assert.ok(filename);
  return filename;
}

const [
  source,
  articleRawSource,
  privacyRawSource,
  html,
  articleHtml,
  privacyHtml,
  styles,
  emittedSource,
  emittedArticleSource,
  sourceArticleImage,
  emittedArticleImage,
  emittedFingerprintedArticleImage,
  favicon,
  devSource,
  socialArticleImage,
] = await Promise.all([
  readFile(path.join(rootDirectory, "content/index.md"), "utf8"),
  readFile(path.join(sourceArticleDirectory, "index.md"), "utf8"),
  readFile(privacySourcePath, "utf8"),
  readFile(path.join(rootDirectory, "dist/index.html"), "utf8"),
  readFile(path.join(outputArticleDirectory, "index.html"), "utf8"),
  readFile(path.join(rootDirectory, "dist/privacy/index.html"), "utf8"),
  readFile(path.join(rootDirectory, "dist", stylesheetFilename), "utf8"),
  readFile(path.join(rootDirectory, "dist/index.md"), "utf8"),
  readFile(path.join(outputArticleDirectory, "index.md"), "utf8"),
  readFile(path.join(sourceArticleDirectory, "browser.png")),
  readFile(path.join(outputArticleDirectory, "browser.png")),
  readFile(
    path.join(outputArticleDirectory, fingerprintedArticleImageFilename),
  ),
  readFile(path.join(rootDirectory, "dist", faviconFilename), "utf8"),
  readFile(path.join(rootDirectory, "scripts/dev.mjs"), "utf8"),
  readFile(path.join(outputArticleDirectory, socialArticleImageFilename)),
]);

const {
  body: articleSource,
  frontMatter: articleFrontMatter,
  hasFrontMatter: articleHasFrontMatter,
} = parseFrontMatter(
  articleRawSource,
  path.join(articlePath, "index.md"),
);
const socialArticleImageMetadata = await sharp(socialArticleImage).metadata();

const responsiveArticleImages = await Promise.all(
  responsiveArticleImageFilenames.map(async (filename) => {
    const contents = await readFile(path.join(outputArticleDirectory, filename));
    const metadata = await sharp(contents).metadata();

    return { contents, filename, metadata };
  }),
);
const articleImageAsset = {
  fingerprintedRelativePath: path.join(
    articlePath,
    fingerprintedArticleImageFilename,
  ),
  responsiveImage: {
    height: 1668,
    variants: responsiveArticleImages
      .map(({ filename, metadata }) => ({
        format: metadata.format,
        relativePath: path.join(articlePath, filename),
        width: metadata.width,
      }))
      .sort((left, right) => left.width - right.width),
    width: 2388,
  },
  socialImage: {
    height: 630,
    relativePath: path.join(articlePath, socialArticleImageFilename),
    type: "image/png",
    width: 1200,
  },
};
const articlePage = {
  source: articleSource,
  sourcePath: path.join(sourceArticleDirectory, "index.md"),
};
const articleAssetsBySourcePath = new Map([
  [path.join(sourceArticleDirectory, "browser.png"), articleImageAsset],
]);

test("parses front matter without rendering it as Markdown", () => {
  assert.equal(articleHasFrontMatter, true);
  assert.equal(
    articleFrontMatter.description,
    "Before writing another helper or installing another package, check what the browser already knows how to do.",
  );
  assert.match(articleSource, /^# Let the Browser Do It for You$/mu);
  assert.doesNotMatch(articleSource, /^---$/mu);
  assert.doesNotMatch(articleHtml, /<p>description:/u);
});

test("rejects malformed or duplicate front matter", () => {
  assert.throws(
    () => parseFrontMatter("---\ndescription: Missing close\n", "article.md"),
    /Unclosed front matter in article\.md/u,
  );
  assert.throws(
    () =>
      parseFrontMatter(
        "---\ndescription: First\ndescription: Second\n---\n# Title\n",
        "article.md",
      ),
    /Duplicate front matter field "description" in article\.md:3/u,
  );
  assert.throws(
    () =>
      parseFrontMatter(
        "---\ndescription without a colon\n---\n# Title\n",
        "article.md",
      ),
    /Invalid front matter in article\.md:2/u,
  );
});

test("requires article descriptions and H1 titles", () => {
  const fixturePath = path.join(
    rootDirectory,
    "content/writing/example/index.md",
  );

  assert.throws(
    () =>
      validateArticleMetadata({
        frontMatter: {},
        hasFrontMatter: false,
        source: "# Example\n",
        sourcePath: fixturePath,
      }),
    /must contain a non-empty front matter description/u,
  );
  assert.throws(
    () =>
      validateArticleMetadata({
        frontMatter: { description: "   " },
        hasFrontMatter: true,
        source: "# Example\n",
        sourcePath: fixturePath,
      }),
    /must contain a non-empty front matter description/u,
  );
  assert.throws(
    () =>
      validateArticleMetadata({
        frontMatter: { description: "A useful description." },
        hasFrontMatter: true,
        source: "Paragraph only.\n",
        sourcePath: fixturePath,
      }),
    /must contain a non-empty H1 title/u,
  );
});

test("requires a local social image with alt text", () => {
  const socialImage = getArticleSocialImage(
    articlePage,
    articleAssetsBySourcePath,
    "https://etiennemartin.ca/",
  );

  assert.deepEqual(socialImage, {
    alt: "Four abstract geometric studies in off-white, gray, and coral",
    height: 630,
    type: "image/png",
    url: `https://etiennemartin.ca/${articlePath}/${socialArticleImageFilename}`,
    width: 1200,
  });
  assert.throws(
    () =>
      getArticleSocialImage(
        { ...articlePage, source: "# Example\n\n![](./browser.png)\n" },
        articleAssetsBySourcePath,
        "https://etiennemartin.ca/",
      ),
    /must give its social sharing image non-empty alt text/u,
  );
  assert.throws(
    () =>
      getArticleSocialImage(
        { ...articlePage, source: "# Example\n\nNo image.\n" },
        articleAssetsBySourcePath,
        "https://etiennemartin.ca/",
      ),
    /must contain a local image for social sharing/u,
  );
});

test("builds every page from its Markdown source", () => {
  assert.ok(html.includes(renderMarkdown(source).trimEnd()));
  assert.ok(
    articleHtml.includes(
      renderMarkdown(articleSource, {
        resolveAssetUrl: createPageAssetResolver(
          articlePage,
          articleAssetsBySourcePath,
        ),
        resolveImageAsset: createPageImageResolver(
          articlePage,
          articleAssetsBySourcePath,
        ),
      }).trimEnd(),
    ),
  );
  const { body, frontMatter } = parseFrontMatter(
    privacyRawSource,
    privacySourcePath,
  );
  assert.ok(privacyHtml.includes(renderMarkdown(body).trimEnd()));
  assert.match(privacyHtml, /<title>Privacy — Etienne Martin<\/title>/u);
  assert.ok(
    privacyHtml.includes(
      '<link rel="canonical" href="https://etiennemartin.ca/privacy/">',
    ),
  );
  assert.ok(
    privacyHtml.includes(
      `<meta name="description" content="${frontMatter.description}">`,
    ),
  );
});

test("puts the Markdown-styled privacy link on its own line above the copyright", () => {
  const copyrightYear = new Date().getUTCFullYear();
  const footer = new RegExp(
    '<footer class="site-footer">\\s*<hr>\\s*<br>\\s*<p>\\s*' +
      '<a class="md-link" data-href="/privacy/" href="/privacy/">' +
      '<span class="md-link-label">Privacy</span></a><br>\\s*<br>\\s*' +
      `© ${copyrightYear} Etienne Martin\\s*</p>\\s*</footer>`,
  );

  for (const document of [html, articleHtml, privacyHtml]) {
    assert.match(document, footer);
    assert.equal(document.match(/<footer class="site-footer">/g)?.length, 1);
  }

  assert.match(
    styles,
    /\.site-footer hr::before\s*{\s*content: "---" \/ "";/,
  );
  assert.match(styles, /\.site-footer hr\s*{[^}]*border: 0;/s);
  assert.match(styles, /\.site-footer\s*{[^}]*font: inherit;/s);
});

test("links the homepage heading and provides a Home link on inner pages", () => {
  assert.doesNotMatch(html, /<nav class="site-navigation"/u);
  assert.match(
    html,
    /<h1><a class="md-link" data-href="\/" href="\/"><span class="md-link-label">Etienne Martin<\/span><\/a><\/h1>/u,
  );

  for (const document of [articleHtml, privacyHtml]) {
    assert.match(
      document,
      /<main>\s*<nav class="site-navigation" aria-label="Site">[\s\S]*?<a class="md-link" data-href="\/" href="\/"><span class="md-link-label">Home<\/span><\/a>[\s\S]*?<\/nav>\s*<article>/u,
    );
    assert.equal(document.match(/<nav class="site-navigation"/gu)?.length, 1);
    assert.doesNotMatch(document, /href="\/"[^>]*target="_blank"/u);
  }
});

test("fingerprints generated assets from their contents", () => {
  assert.equal(
    stylesheetFilename,
    getFingerprintedFilename("styles.css", styles),
  );
  assert.equal(
    faviconFilename,
    getFingerprintedFilename("favicon.svg", favicon),
  );
  assert.equal(
    fingerprintedArticleImageFilename,
    getFingerprintedFilename("browser.png", sourceArticleImage),
  );
  assert.notEqual(
    getFingerprintedFilename("styles.css", `${styles}\n`),
    stylesheetFilename,
  );

  for (const document of [html, articleHtml]) {
    assert.ok(
      document.includes(
        `<link rel="stylesheet" href="/${stylesheetFilename}">`,
      ),
    );
    assert.ok(
      document.includes(
        `<link rel="icon" href="/${faviconFilename}" type="image/svg+xml">`,
      ),
    );
    assert.doesNotMatch(document, /href="\/(?:styles\.css|favicon\.svg)"/);
    assert.doesNotMatch(document, /styles\.css\?v=/);
  }

  assert.match(
    articleHtml,
    new RegExp(
      `<span class="md-image" data-alt="Four abstract geometric studies in off-white, gray, and coral" data-src="\\./browser\\.png"><br><picture><source type="image/webp"`,
    ),
  );
});

test("generates responsive, content-hashed image variants", () => {
  const expectedWidths = [320, 640, 1120];

  for (const { contents, filename, metadata } of responsiveArticleImages) {
    const match = filename.match(
      /^browser-(\d+)w\.[a-f0-9]{12}\.(png|webp)$/u,
    );

    assert.ok(match);
    const width = Number.parseInt(match[1], 10);
    const format = match[2];
    assert.ok(expectedWidths.includes(width));
    assert.equal(metadata.width, width);
    assert.equal(metadata.format, format);
    assert.equal(
      filename,
      getFingerprintedFilename(`browser-${width}w.${format}`, contents),
    );
    assert.ok(contents.byteLength < sourceArticleImage.byteLength);
  }

  for (const width of expectedWidths) {
    assert.ok(getResponsiveArticleImageFilename(width, "png"));
    assert.ok(getResponsiveArticleImageFilename(width, "webp"));
  }
});

test("generates a fingerprinted 1200 by 630 social image", () => {
  assert.equal(socialArticleImageMetadata.format, "png");
  assert.equal(socialArticleImageMetadata.width, 1200);
  assert.equal(socialArticleImageMetadata.height, 630);
  assert.equal(
    socialArticleImageFilename,
    getFingerprintedFilename("browser-social.png", socialArticleImage),
  );
});

test("renders Markdown with semantic HTML", () => {
  const fixture = renderMarkdown(
    "# Name\n\n## Products\n\n*Italic* and **bold**.\n\n- Item\n",
  );

  assert.match(fixture, /<h1>Name<\/h1>/);
  assert.match(fixture, /<h2>Products<\/h2>/);
  assert.match(
    fixture,
    /<em class="md-em" data-marker="\*">Italic<\/em>/,
  );
  assert.match(
    fixture,
    /<strong class="md-strong" data-marker="\*\*">bold<\/strong>/,
  );
  assert.match(fixture, /<ul data-marker="-">\s*<li>/);
  assert.equal(fixture.match(/<br>/g)?.length, 4);
});

test("collapses authored blank lines into one top-level break", () => {
  const fixture = renderMarkdown(
    "# Title\n\n\n\n\nFirst paragraph.\n\n\n\n\nSecond paragraph.\n## Adjacent heading\n\n\n\n\n- One\n- Two\n\n\n\n\n---\n\n\n\n\nAfter.\n",
  );
  const compactFixture = renderMarkdown(
    "# Title\n\nFirst paragraph.\n\nSecond paragraph.\n## Adjacent heading\n\n- One\n- Two\n\n---\n\nAfter.\n",
  );

  assert.equal(fixture, compactFixture);
  assert.equal(
    renderMarkdown("   Trim me   \n"),
    "<p>Trim me</p>\n<br>\n",
  );
  assert.equal(fixture.match(/(?:^|\n)<br>\n/g)?.length, 7);
  assert.match(
    fixture,
    /<h1>Title<\/h1>\s*<br>\s*<p>First paragraph\.<\/p>/,
  );
  assert.match(
    fixture,
    /<p>First paragraph\.<\/p>\s*<br>\s*<p>Second paragraph\.<\/p>/,
  );
  assert.match(
    fixture,
    /<p>Second paragraph\.<\/p>\s*<br>\s*<h2>Adjacent heading<\/h2>/,
  );
  assert.doesNotMatch(
    fixture,
    /<li>One<\/li>\s*<br>\s*<li>Two<\/li>/,
  );
  assert.match(
    fixture,
    /<\/ul>\s*<br>\s*<hr>\s*<br>\s*<p>After\.<\/p>\s*<br>\s*$/,
  );
  assert.match(
    renderMarkdown("- Final item\n"),
    /<li>Final item<\/li>\s*<\/ul>\s*<br>\s*$/,
  );
});

test("keeps list items semantic without custom breaks", () => {
  const unordered = renderMarkdown("- One\n- Two\n- Three\n");
  const ordered = renderMarkdown("1. One\n2. Two\n3. Three\n");

  assert.match(unordered, /<li>One<\/li>\s*<li>Two<\/li>\s*<li>Three<\/li>/);
  assert.match(ordered, /<li>One<\/li>\s*<li>Two<\/li>\s*<li>Three<\/li>/);

  for (const rendered of [unordered, ordered]) {
    assert.doesNotMatch(rendered, /<li>[^<]*<br>/);
    assert.match(rendered, /<\/li>\s+<li>/);
  }
});

test("adds exactly one real break after every top-level block", () => {
  const blockquote = renderMarkdown("> Quoted paragraph.\n\nAfter.\n");
  const looseList = renderMarkdown(
    "- First paragraph.\n\n  Second paragraph.\n\nAfter.\n",
  );
  const tightList = renderMarkdown("- First item\n- Second item\n\nAfter.\n");

  assert.match(
    blockquote,
    /<\/blockquote>\s*<br>\s*<p>After\.<\/p>\s*<br>\s*$/,
  );
  assert.match(
    looseList,
    /<\/ul>\s*<br>\s*<p>After\.<\/p>\s*<br>\s*$/,
  );
  assert.match(
    tightList,
    /<\/ul>\s*<br>\s*<p>After\.<\/p>\s*<br>\s*$/,
  );

  for (const rendered of [blockquote, looseList, tightList]) {
    assert.equal(rendered.match(/(?:^|\n)<br>\n/g)?.length, 2);
  }
});

test("highlights fenced code during the build", () => {
  const fixture = renderMarkdown(
    '```javascript\nconst message = "Hello world";\n```\n',
  );

  assert.match(
    fixture,
    /<code class="hljs language-javascript">/,
  );
  assert.match(fixture, /<span class="hljs-keyword">const<\/span>/);
  assert.match(
    fixture,
    /<span class="hljs-string">&quot;Hello world&quot;<\/span>/,
  );
});

test("safely renders fenced code with an unknown language", () => {
  const fixture = renderMarkdown(
    "```not-a-language\n<script>alert('nope')</script>\n```\n",
  );

  assert.match(fixture, /data-open="```not-a-language"/);
  assert.match(
    fixture,
    /<code>&lt;script&gt;alert\('nope'\)&lt;\/script&gt;\n<\/code>/,
  );
  assert.doesNotMatch(fixture, /class="hljs/);
  assert.doesNotMatch(fixture, /<script>/);
});

test("renders raw-looking external links that open in a new tab", () => {
  const fixture = renderMarkdown(
    "## Products\n\n- [Example](https://example.com/path?q=1&ref=test)\n",
  );

  assert.match(fixture, /<h2>Products<\/h2>/);
  assert.ok(
    fixture.includes(
      '<a class="md-link" data-href="https://example.com/path?q=1&amp;ref=test" href="https://example.com/path?q=1&amp;ref=test" target="_blank" rel="noopener noreferrer"><span class="md-link-label">Example</span></a>',
    ),
  );
  assert.doesNotMatch(fixture, /<a[^>]*>https:\/\/example\.com/);
  assert.doesNotMatch(fixture, /<span class="md-link"/);
  assert.doesNotMatch(fixture, /data-external/);
});

test("keeps internal links in the current tab", () => {
  const fixture = renderMarkdown("[Notes](/notes/)\n");

  assert.match(
    fixture,
    /<a class="md-link" data-href="\/notes\/" href="\/notes\/"><span class="md-link-label">Notes<\/span><\/a>/,
  );
  assert.doesNotMatch(fixture, /target="_blank"/);
});

test("makes autolink syntax part of the link target", () => {
  const webFixture = renderMarkdown("<https://example.com/path>\n");
  const emailFixture = renderMarkdown("<hello@example.com>\n");

  assert.match(
    webFixture,
    /<a class="md-autolink" href="https:\/\/example\.com\/path" target="_blank" rel="noopener noreferrer"><span class="md-link-label">https:\/\/example\.com\/path<\/span><\/a>/,
  );
  assert.doesNotMatch(webFixture, /<span class="md-autolink"/);
  assert.match(
    emailFixture,
    /<a class="md-autolink" href="mailto:hello@example\.com"><span class="md-link-label">hello@example\.com<\/span><\/a>/,
  );
  assert.doesNotMatch(emailFixture, /target="_blank"/);
});

test("keeps link titles on the full link target", () => {
  const fixture = renderMarkdown('[Notes](/notes/ "Read more")\n');

  assert.match(
    fixture,
    /<a class="md-link" data-href="\/notes\/" data-title="Read more" href="\/notes\/" title="Read more"><span class="md-link-label">Notes<\/span><\/a>/,
  );
});

test("renders Markdown images as semantic images", () => {
  const fixture = renderMarkdown("![Diagram](./diagram.png)\n");

  assert.match(
    fixture,
    /<span class="md-image" data-alt="Diagram" data-src="\.\/diagram\.png"><br><img src="\.\/diagram\.png" alt="Diagram"><\/span>/,
  );
  assert.match(fixture, /<\/span><\/p>\s*<br>\s*$/);
});

test("renders responsive local images with srcset", () => {
  const webpSrcset = [320, 640, 1120]
    .map(
      (width) =>
        `./${getResponsiveArticleImageFilename(width, "webp")} ${width}w`,
    )
    .join(", ");
  const pngSrcset = [320, 640, 1120]
    .map(
      (width) =>
        `./${getResponsiveArticleImageFilename(width, "png")} ${width}w`,
    )
    .join(", ");

  assert.ok(
    articleHtml.includes(
      `<picture><source type="image/webp" srcset="${webpSrcset}">`,
    ),
  );
  assert.ok(
    articleHtml.includes(
      `<img src="./${getResponsiveArticleImageFilename(1120, "png")}" srcset="${pngSrcset}" width="2388" height="1668" alt="Four abstract geometric studies in off-white, gray, and coral">`,
    ),
  );
  assert.doesNotMatch(articleHtml, /\ssizes=/u);
  assert.doesNotMatch(articleHtml, /<img[^>]*loading="lazy"/u);
});

test("resolves asset URLs without changing their Markdown decoration", () => {
  const fixture = renderMarkdown(
    "[![Diagram](./diagram.png)](./diagram.pdf)\n",
    {
      resolveAssetUrl: (url) =>
        ({
          "./diagram.pdf": "./diagram.222222222222.pdf",
          "./diagram.png": "./diagram.111111111111.png",
        })[url] ?? url,
    },
  );

  assert.ok(
    fixture.includes(
      '<a class="md-link" data-href="./diagram.pdf" href="./diagram.222222222222.pdf"><span class="md-link-label"><span class="md-image" data-alt="Diagram" data-src="./diagram.png"><br><img src="./diagram.111111111111.png" alt="Diagram"></span></span></a>',
    ),
  );
});

test("fingerprints root-relative content asset URLs", () => {
  const assetSourcePath = path.join(sourceArticleDirectory, "browser.png");
  const resolver = createPageAssetResolver(
    { sourcePath: path.join(sourceArticleDirectory, "index.md") },
    new Map([
      [
        assetSourcePath,
        {
          fingerprintedRelativePath: path.join(
            articlePath,
            fingerprintedArticleImageFilename,
          ),
          sourcePath: assetSourcePath,
        },
      ],
    ]),
  );
  const authoredUrl = `/${articlePath}/browser.png?download=1#preview`;
  const resolvedUrl = `/${articlePath}/${fingerprintedArticleImageFilename}?download=1#preview`;
  const fixture = renderMarkdown(`![Diagram](${authoredUrl})\n`, {
    resolveAssetUrl: resolver,
  });

  assert.equal(resolver(authoredUrl), resolvedUrl);
  assert.ok(
    fixture.includes(
      `<span class="md-image" data-alt="Diagram" data-src="${authoredUrl}"><br><img src="${resolvedUrl}" alt="Diagram"></span>`,
    ),
  );
});

test("resolves responsive image candidates with URL suffixes", () => {
  const resolver = createPageImageResolver(
    articlePage,
    articleAssetsBySourcePath,
  );
  const authoredUrl = `/${articlePath}/browser.png?download=1#preview`;
  const resolved = resolver(authoredUrl);

  assert.ok(resolved);
  assert.equal(resolved.width, 2388);
  assert.equal(resolved.height, 1668);
  assert.equal("sizes" in resolved, false);
  assert.equal(
    resolved.src,
    `/${articlePath}/${getResponsiveArticleImageFilename(1120, "png")}?download=1#preview`,
  );

  for (const width of [320, 640, 1120]) {
    assert.ok(
      resolved.srcset.includes(
        `/${articlePath}/${getResponsiveArticleImageFilename(width, "png")}?download=1#preview ${width}w`,
      ),
    );
    assert.ok(
      resolved.sources[0].srcset.includes(
        `/${articlePath}/${getResponsiveArticleImageFilename(width, "webp")}?download=1#preview ${width}w`,
      ),
    );
  }
});

test("rejects content assets that collide with reserved build outputs", () => {
  const asset = {
    fingerprintedRelativePath: path.join(
      articlePath,
      "demo.111111111111.html",
    ),
    relativePath: path.join(articlePath, "index.html"),
    sourcePath: path.join(sourceArticleDirectory, "index.html"),
  };
  const generatedPage = {
    relativePath: path.join(articlePath, "index.html"),
    sourcePath: `rendered HTML from ${path.join(sourceArticleDirectory, "index.md")}`,
  };

  assert.throws(
    () => validateAssetOutputPaths([asset], [generatedPage]),
    /Build output collision at .*index\.html/u,
  );

  assert.throws(
    () =>
      validateAssetOutputPaths(
        [
          {
            ...asset,
            relativePath: stylesheetFilename,
          },
        ],
        [
          {
            relativePath: stylesheetFilename,
            sourcePath: path.join(rootDirectory, "src/styles.css"),
          },
        ],
      ),
    /Build output collision at styles\.[a-f0-9]{12}\.css/u,
  );

  assert.throws(
    () =>
      validateAssetOutputPaths([
        {
          ...asset,
          relativePath: path.join(articlePath, "browser.png"),
          responsiveImage: {
            variants: [
              {
                format: "webp",
                relativePath: path.join(articlePath, "browser.png"),
                width: 320,
              },
            ],
          },
        },
      ]),
    /Build output collision at .*browser\.png/u,
  );

  assert.throws(
    () =>
      validateAssetOutputPaths([
        {
          ...asset,
          relativePath: path.join(articlePath, "browser.png"),
          socialImage: {
            relativePath: path.join(articlePath, "browser.png"),
          },
        },
      ]),
    /Build output collision at .*browser\.png/u,
  );
});

test("preserves authored unordered and ordered list markers", () => {
  const fixture = renderMarkdown("+ Plus\n\n3) Three\n4) Four\n");

  assert.match(fixture, /<ul data-marker="\+">/);
  assert.match(
    fixture,
    /<ol start="3" data-delimiter="\)" style="--markdown-list-start: 2">/,
  );
});

test("keeps wide tables scrollable without widening the page", () => {
  const fixture = renderMarkdown(
    "| Column | Value |\n| --- | --- |\n| Table | Cell |\n",
  );
  const tableRule = styles.match(/^table\s*{[^}]*}/ms)?.[0];
  const tableScrollRule = styles.match(
    /^\.md-table-scroll\s*{[^}]*}/ms,
  )?.[0];
  const tableCellRule = styles.match(/th,\s*td\s*{[^}]*}/s)?.[0];
  const leadingPipeRule = styles.match(
    /\.md-table-scroll th::before,\s*\.md-table-scroll td::before\s*{[^}]*}/s,
  )?.[0];
  const trailingPipeRule = styles.match(
    /\.md-table-scroll th:last-child::after,\s*\.md-table-scroll td:last-child::after\s*{[^}]*}/s,
  )?.[0];
  const tableHeaderRule = styles.match(
    /\.md-table-scroll thead th\s*{[^}]*}/s,
  )?.[0];
  const tableHtml = fixture.match(/<table>[\s\S]*<\/table>/u)?.[0];

  assert.match(fixture, /<div class="md-table-scroll"><table>/);
  assert.match(fixture, /<\/table>\s*<\/div>/);
  assert.match(tableHtml, /<thead>/u);
  assert.match(tableHtml, /<tbody>/u);
  assert.match(tableHtml, /<tr>/u);
  assert.match(tableHtml, /<th>Column<\/th>/u);
  assert.match(tableHtml, /<td>Table<\/td>/u);
  assert.doesNotMatch(tableHtml, /<span\b|[|+]/u);
  assert.match(tableRule, /margin-inline: 0;/);
  assert.match(tableRule, /border-collapse: separate;/);
  assert.match(tableRule, /border-spacing: 0;/);
  assert.doesNotMatch(tableRule, /display:/);
  assert.match(tableScrollRule, /width: 100vw;/);
  assert.match(tableScrollRule, /max-width: none;/);
  assert.match(
    tableScrollRule,
    /margin-inline-start: calc\(0px - var\(--page-gutter\)\);/,
  );
  assert.match(
    tableScrollRule,
    /padding-inline-start: var\(--page-gutter\);/,
  );
  assert.match(tableScrollRule, /padding-inline-end: var\(--page-gutter\);/);
  assert.match(tableScrollRule, /overflow-x: auto;/);
  assert.match(tableScrollRule, /overflow-y: hidden;/);
  assert.match(tableScrollRule, /overscroll-behavior-inline: contain;/);
  assert.match(tableCellRule, /position: relative;/);
  assert.match(tableCellRule, /padding-inline: 2ch;/);
  assert.match(tableCellRule, /text-align: left !important;/);
  assert.match(tableCellRule, /vertical-align: top;/);
  assert.doesNotMatch(tableCellRule, /white-space: nowrap;/);
  assert.match(leadingPipeRule, /content: "\| " \/ "";/);
  assert.match(leadingPipeRule, /font-weight: 400;/);
  assert.match(leadingPipeRule, /pointer-events: none;/);
  assert.match(trailingPipeRule, /content: " \|" \/ "";/);
  assert.match(trailingPipeRule, /font-weight: 400;/);
  assert.match(trailingPipeRule, /pointer-events: none;/);
  assert.match(
    tableHeaderRule,
    /border-block-end: 1px dashed var\(--muted\);/,
  );
  assert.match(
    styles,
    /\.md-table-scroll th::before,[\s\S]*?\.site-footer hr::before\s*{[^}]*user-select: none;/s,
  );
  assert.match(styles, /article th\s*{\s*white-space: nowrap;\s*}/s);
});

test("styles semantic elements as raw Markdown", () => {
  assert.match(styles, /--selection: #ff7b72;/);

  const htmlRule = styles.match(/html\s*{[^}]*}/s)?.[0];
  const codeFontRule = styles.match(
    /\.md-inline-code,\s*\.md-code-block,\s*\.md-code-block code\s*{[^}]*}/s,
  )?.[0];
  const inlineCodeRule = styles.match(/\.md-inline-code\s*{[^}]*}/s)?.[0];
  const codeBlockRule = styles.match(/\.md-code-block\s*{[^}]*}/s)?.[0];
  const codeContentRule = [
    ...styles.matchAll(/\.md-code-block code\s*{[^}]*}/gs),
  ]
    .map(([rule]) => rule)
    .find((rule) => rule.includes("width: max-content"));
  const bodyRule = styles.match(/body\s*{[^}]*}/s)?.[0];
  const mainRule = styles.match(/^main\s*{[^}]*}/ms)?.[0];
  const headingRule = styles.match(/h1,[\s\S]*?h6\s*{[^}]*}/s)?.[0];
  const blockSpacingRule = styles.match(
    /p,\s*ul,\s*ol,\s*blockquote,\s*pre,\s*hr\s*{[^}]*}/s,
  )?.[0];
  const listItemRule = styles.match(/^li\s*{[^}]*}/ms)?.[0];
  const imageRule = styles.match(/\.md-image img\s*{[^}]*}/s)?.[0];
  const footerRule = styles.match(
    /^\.site-footer\s*{[^}]*}/ms,
  )?.[0];
  const footerParagraphRule = styles.match(/\.site-footer p\s*{[^}]*}/s)?.[0];

  assert.ok(htmlRule);
  assert.ok(codeFontRule);
  assert.ok(inlineCodeRule);
  assert.ok(codeBlockRule);
  assert.ok(codeContentRule);
  assert.ok(bodyRule);
  assert.ok(mainRule);
  assert.ok(headingRule);
  assert.ok(blockSpacingRule);
  assert.ok(listItemRule);
  assert.ok(imageRule);
  assert.ok(footerRule);
  assert.ok(footerParagraphRule);
  assert.match(styles, /h2::before\s*{\s*content: "## " \/ "";/);
  assert.match(styles, /ul > li::before\s*{[^}]*content: "- " \/ "";/s);
  assert.match(
    styles,
    /\.md-link::after\s*{\s*content: "\]\(" attr\(data-href\) "\)" \/ "";/,
  );
  assert.match(
    styles,
    /\.md-image::before\s*{[^}]*content: "!\[" attr\(data-alt\) "\]\(" attr\(data-src\) "\)" \/ "";/s,
  );
  assert.match(styles, /user-select: none;/);
  assert.match(
    styles,
    /\.md-link,[\s\S]*\.md-autolink\s*{\s*font-weight: 400;\s*overflow-wrap: anywhere;/,
  );
  assert.match(
    styles,
    /\.md-link:is\(:hover, :focus-visible\) > \.md-link-label,[\s\S]*\.md-autolink:is\(:hover, :focus-visible\) > \.md-link-label\s*{[^}]*text-decoration: underline;[^}]*text-decoration-color: var\(--muted\);/s,
  );
  assert.match(
    styles,
    /\.md-link::before,[\s\S]*\.md-autolink::after\s*{\s*cursor: pointer;/,
  );
  assert.match(styles, /h1,[\s\S]*font: inherit;[\s\S]*font-weight: 700;/);
  assert.match(styles, /h1,[\s\S]*text-transform: uppercase;/);
  assert.match(styles, /\.md-link-label\s*{\s*font-weight: 600;/);
  assert.match(
    styles,
    /a\s*{[^}]*font-weight: 600;[^}]*text-decoration: none;/s,
  );
  assert.match(styles, /--page-gutter: 40px;/);
  assert.match(styles, /--content-width: 560px;/);
  assert.match(htmlRule, /(?:^|\n)\s*-webkit-text-size-adjust:\s*100%;/);
  assert.match(htmlRule, /(?:^|\n)\s*text-size-adjust:\s*100%;/);
  assert.match(codeFontRule, /font:\s*inherit;/);
  assert.match(inlineCodeRule, /color: var\(--muted\);/);
  assert.match(bodyRule, /padding-block: var\(--page-gutter\);/);
  assert.match(bodyRule, /padding-inline: var\(--page-gutter\);/);
  assert.match(bodyRule, /font-size: 13px;/);
  assert.match(bodyRule, /line-height: 21px;/);
  assert.match(mainRule, /width: 100%;/);
  assert.match(mainRule, /max-width: var\(--content-width\);/);
  assert.doesNotMatch(styles, /article\s*>/);
  assert.match(headingRule, /margin: 0;/);
  assert.doesNotMatch(styles, /text-wrap:/);
  assert.doesNotMatch(headingRule, /padding-(?:top|block)/);
  assert.match(blockSpacingRule, /margin: 0;/);
  assert.doesNotMatch(listItemRule, /display:/);
  assert.doesNotMatch(listItemRule, /vertical-align:/);
  assert.match(imageRule, /margin: 0;/);
  assert.match(codeBlockRule, /width: 100vw;/);
  assert.match(codeBlockRule, /margin-block: 0;/);
  assert.match(
    codeBlockRule,
    /margin-inline-start: calc\(0px - var\(--page-gutter\)\);/,
  );
  assert.match(codeBlockRule, /margin-inline-end: 0;/);
  assert.match(codeBlockRule, /padding-block: 0;/);
  assert.match(
    codeBlockRule,
    /padding-inline-start: var\(--page-gutter\);/,
  );
  assert.match(codeBlockRule, /padding-inline-end: 0;/);
  assert.match(codeContentRule, /display: block;/);
  assert.match(codeContentRule, /box-sizing: content-box;/);
  assert.match(codeContentRule, /width: max-content;/);
  assert.match(
    codeContentRule,
    /min-width: calc\(100% - var\(--page-gutter\)\);/,
  );
  assert.match(
    codeContentRule,
    /padding-inline-end: var\(--page-gutter\);/,
  );
  assert.match(codeContentRule, /color: var\(--syntax-default\);/);
  assert.match(codeBlockRule, /border-radius: 0;/);
  assert.doesNotMatch(codeBlockRule, /background(?:-color)?\s*:/);
  assert.doesNotMatch(codeContentRule, /background(?:-color)?\s*:/);
  assert.doesNotMatch(styles, /--code-background:/);
  assert.match(codeBlockRule, /white-space: pre;/);
  assert.match(codeBlockRule, /overflow-x: auto;/);
  assert.match(codeBlockRule, /overflow-wrap: normal;/);
  assert.doesNotMatch(codeBlockRule, /pre-wrap|anywhere/);
  assert.match(styles, /--syntax-default: #c9d1d9;/);
  assert.match(styles, /--syntax-keyword: #ff7b72;/);
  assert.match(styles, /--syntax-title: #d2a8ff;/);
  assert.match(styles, /--syntax-constant: #79c0ff;/);
  assert.match(styles, /--syntax-string: #a5d6ff;/);
  assert.match(styles, /--syntax-built-in: #ffa657;/);
  assert.match(
    styles,
    /\.hljs-keyword,[^}]*color: var\(--syntax-keyword\);/s,
  );
  assert.match(
    styles,
    /\.hljs-title,[^}]*color: var\(--syntax-title\);/s,
  );
  assert.match(
    styles,
    /\.hljs-name,[^}]*color: var\(--syntax-tag\);/s,
  );
  assert.doesNotMatch(
    styles,
    /\.hljs\s*{[^}]*background(?:-color)?\s*:/s,
  );
  assert.match(
    styles,
    /@media \(max-width: 600px\)\s*{\s*:root\s*{\s*--page-gutter: 24px;/s,
  );
  assert.match(
    styles,
    /@media \(max-width: 600px\)[\s\S]*?body\s*{\s*font-size: 12px;\s*line-height: 20px;/s,
  );
  assert.doesNotMatch(
    footerRule,
    /padding-(?:block|top|bottom)/,
  );
  assert.match(footerRule, /margin-block: 0;/);
  assert.match(footerParagraphRule, /margin: 0;/);
  assert.match(styles, /\.site-footer hr\s*{[^}]*margin: 0;/s);
  assert.doesNotMatch(styles, /margin-(?:top|bottom):\s*20px;/);
  assert.doesNotMatch(styles, /padding-top:\s*20px;/);
});

test("owns the page gutter at the layout level", () => {
  const fixture = renderMarkdown(
    "| Column | Value |\n| --- | --- |\n| Table | Cell |\n\n> Quote\n",
  );
  const pageGutterSelectors = [
    ...styles.matchAll(
      /([^{}]+)\{([^{}]*var\(--page-gutter\)[^{}]*)\}/g,
    ),
  ].map(([, selector]) => selector.trim());

  assert.match(fixture, /<div class="md-table-scroll"><table>/);
  assert.match(fixture, /<blockquote>/);
  assert.deepEqual(pageGutterSelectors, [
    "body",
    ".md-table-scroll",
    ".md-code-block",
    ".md-code-block code",
  ]);
  assert.equal(styles.match(/width:\s*100vw;/g)?.length, 2);
  assert.equal(
    styles.match(
      /margin-inline-start:\s*calc\(0px - var\(--page-gutter\)\);/g,
    )?.length,
    2,
  );
  assert.doesNotMatch(styles, /article\s*>/);
});

test("emits exact Markdown sources and colocated assets", () => {
  assert.equal(emittedSource, source);
  assert.equal(emittedArticleSource, articleRawSource);
  assert.deepEqual(emittedArticleImage, sourceArticleImage);
  assert.deepEqual(emittedFingerprintedArticleImage, sourceArticleImage);
  assert.deepEqual(articleDistFiles.sort(), [
    ...responsiveArticleImageFilenames,
    fingerprintedArticleImageFilename,
    socialArticleImageFilename,
    "browser.png",
    "index.html",
    "index.md",
  ].sort());
});

test("ships one minimal favicon", () => {
  assert.match(
    html,
    new RegExp(
      `<link rel="icon" href="/${faviconFilename.replaceAll(".", "\\.")}" type="image/svg\\+xml">`,
    ),
  );
  assert.match(favicon, /<svg[^>]*viewBox="0 0 64 64"/);
  assert.match(favicon, /<path[\s\S]*fill="#e9e9eb"/);
  assert.doesNotMatch(favicon, /<text\b|stroke=/i);
  assert.doesNotMatch(favicon, /#f3ef6d/i);
  assert.deepEqual(
    distFiles.filter((file) => /favicon|apple-touch|icon-\d/i.test(file)),
    [faviconFilename],
  );
});

test("ships no client-side JavaScript", () => {
  assert.doesNotMatch(html, /<script\b/i);
  assert.doesNotMatch(articleHtml, /<script\b/i);
  assert.equal(
    [...distFiles, ...articleDistFiles].some((file) => file.endsWith(".js")),
    false,
  );
  assert.doesNotMatch(devSource, /EventSource|__reload|<script\b/i);
});

test("builds the homepage Writing section and internal article link", () => {
  assert.match(html, /<title>Etienne Martin<\/title>/);
  assert.match(
    html,
    /<meta name="description" content="Software engineer and architect focused on distributed systems, based in Lisbon, Portugal\.">/,
  );
  assert.match(
    html,
    /<link rel="canonical" href="https:\/\/etiennemartin\.ca\/">/,
  );
  assert.match(html, /<meta name="twitter:card" content="summary">/);
  assert.doesNotMatch(html, /(?:og|twitter):image/u);
  assert.match(html, /<h2>Writing<\/h2>/);
  assert.match(
    html,
    /<a class="md-link" data-href="\/writing\/let-the-browser-do-it-for-you\/" href="\/writing\/let-the-browser-do-it-for-you\/"><span class="md-link-label">Let the Browser Do It for You<\/span><\/a>/,
  );
  assert.doesNotMatch(
    html,
    /href="\/writing\/let-the-browser-do-it-for-you\/"[^>]*target="_blank"/,
  );
  assert.match(html, /<h2>Links<\/h2>/);
  assert.match(html, /href="https:\/\/x\.com\/_etiennemartin"/);
  assert.doesNotMatch(html, /github\.com\/sudden-network|Sudden’s GitHub/);
  assert.doesNotMatch(html, /Thinking out Loud/);
});

test("builds the article at its folder-derived route", () => {
  const socialImageUrl = `https://etiennemartin.ca/${articlePath}/${socialArticleImageFilename}`;
  const socialImageAlt =
    "Four abstract geometric studies in off-white, gray, and coral";

  assert.match(
    articleHtml,
    /<title>Let the Browser Do It for You — Etienne Martin<\/title>/,
  );
  assert.ok(
    articleHtml.includes(
      `<meta name="description" content="${articleFrontMatter.description}">`,
    ),
  );
  assert.match(articleHtml, /<meta property="og:type" content="article">/);
  assert.match(
    articleHtml,
    /<meta property="og:title" content="Let the Browser Do It for You">/,
  );
  assert.ok(
    articleHtml.includes(
      `<meta property="og:description" content="${articleFrontMatter.description}">`,
    ),
  );
  assert.match(
    articleHtml,
    /<link rel="canonical" href="https:\/\/etiennemartin\.ca\/writing\/let-the-browser-do-it-for-you\/">/,
  );
  assert.match(
    articleHtml,
    /<meta property="og:url" content="https:\/\/etiennemartin\.ca\/writing\/let-the-browser-do-it-for-you\/">/,
  );
  for (const metadata of [
    `<meta property="og:image" content="${socialImageUrl}">`,
    `<meta property="og:image:secure_url" content="${socialImageUrl}">`,
    '<meta property="og:image:type" content="image/png">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${socialImageAlt}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="Let the Browser Do It for You">',
    `<meta name="twitter:description" content="${articleFrontMatter.description}">`,
    `<meta name="twitter:image" content="${socialImageUrl}">`,
    `<meta name="twitter:image:alt" content="${socialImageAlt}">`,
  ]) {
    assert.ok(articleHtml.includes(metadata));
  }
  assert.match(articleHtml, /<h1>Let the Browser Do It for You<\/h1>/);
  assert.match(
    articleHtml,
    new RegExp(
      `<img src="\\./${getResponsiveArticleImageFilename(1120, "png").replaceAll(".", "\\.")}"[^>]*alt="Four abstract geometric studies in off-white, gray, and coral">`,
    ),
  );
  assert.match(articleHtml, /<h2>URLs<\/h2>/);
  assert.match(articleHtml, /data-open="```javascript"/);
  assert.doesNotMatch(articleSource, /export const metadata|require\(/);
});

test("keeps the article text free of em dashes", () => {
  const emDash = /—|&mdash;|&#8212;|&#x2014;/i;

  assert.doesNotMatch(articleSource, emDash);
  assert.doesNotMatch(renderMarkdown(articleSource), emDash);
});

test("the development server watches content and serves directory routes", () => {
  assert.match(devSource, /path\.join\(rootDirectory, "content"\)/);
  assert.match(devSource, /fileStats\.isDirectory\(\)/);
  assert.match(devSource, /Location: `\$\{pathname\}\//);
  assert.match(devSource, /\["\.png", "image\/png"\]/);
});
