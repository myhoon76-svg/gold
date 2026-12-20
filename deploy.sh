#!/usr/bin/env bash
# NADIA의 보물창고 → GitHub Pages 배포/검증 스크립트
# 사용: bash deploy.sh [owner/repo]   (기본값: myhoon76-svg/gold)
# 전제: 저장소가 이미 존재하고(빈 저장소) Pickle GitHub 연결이 그 저장소에 접근 가능해야 함.
set -u
REPO="${1:-myhoon76-svg/gold}"
OWNER="${REPO%%/*}"; NAME="${REPO##*/}"
DIR="$(cd "$(dirname "$0")" && pwd)"
URL="https://${OWNER}.github.io/${NAME}/"

echo "== 1. 저장소 확인: $REPO"
if ! gh api "repos/$REPO" --jq '.full_name' >/dev/null 2>&1; then
  echo "FAIL: 저장소를 읽을 수 없습니다(없음 또는 Pickle에 권한 없음). github.com/new 에서 Public으로 만들고 연결 목록에 추가하세요."
  exit 2
fi
gh api "repos/$REPO" --jq '{name:.name, visibility:.visibility, default_branch:.default_branch, size:.size}'

echo "== 2. 푸시"
cd "$DIR" || exit 1
git remote remove origin 2>/dev/null
git remote add origin "https://github.com/$REPO.git"
git push -u origin main || { echo "FAIL: 푸시 실패(권한/브랜치 보호 확인)"; exit 3; }

echo "== 3. Pages 활성화"
if gh api "repos/$REPO/pages" >/dev/null 2>&1; then
  echo "이미 설정됨:"; gh api "repos/$REPO/pages" --jq '{status:.status, url:.html_url, branch:.source.branch, path:.source.path}'
else
  gh api -X POST "repos/$REPO/pages" -f build_type=legacy -f 'source[branch]=main' -f 'source[path]=/' \
    || gh api -X PUT "repos/$REPO/pages" -f build_type=legacy -f 'source[branch]=main' -f 'source[path]=/' \
    || { echo "FAIL: Pages 활성화 실패(Pages: write 권한 없음 가능). 사용자가 Settings → Pages → Deploy from a branch → main / (root) 로 설정해야 함."; }
fi

echo "== 4. 빌드 대기"
for i in $(seq 1 40); do
  ST="$(gh api "repos/$REPO/pages/builds/latest" --jq '.status' 2>/dev/null || echo pending)"
  echo "  [$i] build status = $ST"
  [ "$ST" = "built" ] && break
  [ "$ST" = "errored" ] && { echo "FAIL: 빌드 오류"; gh api "repos/$REPO/pages/builds/latest" --jq '.error'; break; }
  sleep 15
done

echo "== 5. HTTP 확인 (암호화 배포본)"
curl -sI -o /dev/null -w 'index.html → %{http_code}\n' "$URL"
curl -sI -o /dev/null -w 'photos/f/2011-09-22a.jpg (평문, 404여야 함) → %{http_code}\n' "${URL}photos/f/2011-09-22a.jpg"
curl -sI -o /dev/null -w 'photos/f/2011-09-22a.jpg.enc → %{http_code}\n' "${URL}photos/f/2011-09-22a.jpg.enc"
echo "라이브 URL: $URL"
